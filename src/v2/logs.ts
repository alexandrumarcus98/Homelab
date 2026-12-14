import {
  LOG_VOLUME_BUCKET_SEC,
  type LogLine,
  type LogVolume,
  type LogVolumeBucket,
  type LogVolumeRange,
} from "../contract/v2";
import type { Env } from "../types";

const VALID_LEVELS = new Set<LogLine["level"]>(["debug", "info", "warn", "error"]);

export interface QueryLogsParams {
  after?: number;
  levels?: string[];
  scopes?: string[];
  q?: string;
  limit?: number;
  /** Inclusive lower bound on ts (unix seconds). */
  since?: number;
  /** Exclusive upper bound on ts (unix seconds). */
  until?: number;
}

interface LogRow {
  id: number;
  ts: number;
  node_id: string;
  scope: string;
  unit: string;
  level: string;
  msg: string;
}

function rowToLogLine(row: LogRow): LogLine {
  return {
    id: row.id,
    ts: row.ts,
    nodeId: row.node_id,
    scope: row.scope,
    unit: row.unit,
    level: (VALID_LEVELS.has(row.level as LogLine["level"]) ? row.level : "info") as LogLine["level"],
    msg: row.msg,
  };
}

export function parseCsvParam(raw: string | null): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

const MAX_SCOPES = 16;

function appendLevelFilter(where: string[], binds: unknown[], rawLevels: string[] | undefined): void {
  const levels = (rawLevels ?? []).map((l) => l.toLowerCase()).filter((l) => VALID_LEVELS.has(l as LogLine["level"]));
  if (levels.length > 0) {
    where.push(`level IN (${levels.map(() => "?").join(", ")})`);
    binds.push(...levels);
  }
}

function appendScopeAndQueryFilters(
  where: string[],
  binds: unknown[],
  rawScopes: string[] | undefined,
  rawQ: string | undefined,
): void {
  const scopes = (rawScopes ?? [])
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, MAX_SCOPES);
  if (scopes.length > 0) {
    where.push(`scope IN (${scopes.map(() => "?").join(", ")})`);
    binds.push(...scopes);
  }

  const q = rawQ?.trim();
  if (q) {
    where.push("instr(lower(msg), lower(?)) > 0");
    binds.push(q.slice(0, 256));
  }
}

function isFiniteNumber(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n);
}

function appendTimeWindow(
  where: string[],
  binds: unknown[],
  since: number | undefined,
  until: number | undefined,
): void {
  if (isFiniteNumber(since)) {
    where.push("ts >= ?");
    binds.push(Math.floor(since));
  }
  if (isFiniteNumber(until)) {
    where.push("ts < ?");
    binds.push(Math.floor(until));
  }
}

export function parseLogVolumeRange(raw: string | null): LogVolumeRange | null {
  if (raw === null || raw === "") return "24h";
  return raw === "1h" || raw === "6h" || raw === "24h" ? raw : null;
}

export interface QueryLogVolumeParams {
  range: LogVolumeRange;
  nowSec: number;
  scopes?: string[];
  q?: string;
}

/**
 * Counts log lines per level in fixed buckets ending at the bucket after `nowSec`.
 * Every bucket in the window is returned, zero-filled, oldest first.
 */
export async function queryLogVolume(db: D1Database, params: QueryLogVolumeParams): Promise<LogVolume> {
  const bucketSec = LOG_VOLUME_BUCKET_SEC[params.range];
  const count = (params.range === "1h" ? 3600 : params.range === "6h" ? 21_600 : 86_400) / bucketSec;
  const to = (Math.floor(params.nowSec / bucketSec) + 1) * bucketSec;
  const from = to - count * bucketSec;

  const where: string[] = [];
  const binds: unknown[] = [];
  appendTimeWindow(where, binds, from, to);
  appendScopeAndQueryFilters(where, binds, params.scopes, params.q);

  const res = await db
    .prepare(
      `SELECT (ts / ?) * ? AS t, level, COUNT(*) AS n FROM log_lines WHERE ${where.join(" AND ")} GROUP BY t, level`,
    )
    .bind(bucketSec, bucketSec, ...binds)
    .all<{ t: number; level: string; n: number }>();

  const buckets: LogVolumeBucket[] = Array.from({ length: count }, (_, i) => ({
    t: from + i * bucketSec,
    error: 0,
    warn: 0,
    info: 0,
    debug: 0,
  }));
  for (const row of res.results ?? []) {
    const bucket = buckets[Math.floor((row.t - from) / bucketSec)];
    if (!bucket) continue;
    const level = VALID_LEVELS.has(row.level as LogLine["level"]) ? (row.level as LogLine["level"]) : "info";
    bucket[level] += row.n;
  }

  return { range: params.range, bucketSec, from, to, buckets };
}

export async function queryLogs(
  db: D1Database,
  params: QueryLogsParams,
): Promise<{ lines: LogLine[]; cursor: number }> {
  const limit = Math.min(500, Math.max(1, Math.round(params.limit ?? 100)));
  const where: string[] = [];
  const binds: unknown[] = [];

  const hasAfter = typeof params.after === "number" && Number.isFinite(params.after) && params.after > 0;
  if (hasAfter) {
    where.push("id > ?");
    binds.push(Math.round(params.after as number));
  }

  appendLevelFilter(where, binds, params.levels);
  appendScopeAndQueryFilters(where, binds, params.scopes, params.q);
  appendTimeWindow(where, binds, params.since, params.until);

  const whereClause = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
  const sql = hasAfter
    ? `SELECT id, ts, node_id, scope, unit, level, msg FROM log_lines ${whereClause} ORDER BY id ASC LIMIT ?`
    : `SELECT id, ts, node_id, scope, unit, level, msg FROM log_lines ${whereClause} ORDER BY id DESC LIMIT ?`;

  const res = await db
    .prepare(sql)
    .bind(...binds, limit)
    .all<LogRow>();

  const rows = res.results ?? [];
  if (!hasAfter) {
    rows.reverse();
  }
  const lines = rows.map(rowToLogLine);
  const cursor = lines.length > 0 ? lines[lines.length - 1].id : hasAfter ? Math.round(params.after as number) : 0;

  return { lines, cursor };
}

export interface LogStreamOptions {
  maxDurationMs?: number;
  pollIntervalMs?: number;
  pingIntervalMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

export function createLogStreamResponse(request: Request, url: URL, env: Env, opts: LogStreamOptions = {}): Response {
  const maxDurationMs = opts.maxDurationMs ?? 55_000;
  const pollIntervalMs = opts.pollIntervalMs ?? 3_000;
  const pingIntervalMs = opts.pingIntervalMs ?? 15_000;

  const lastEventHeader = request.headers.get("last-event-id");
  const afterRaw = lastEventHeader ?? url.searchParams.get("after");
  const parsedAfter = afterRaw !== null ? Number(afterRaw) : Number.NaN;
  const hasSeed = Number.isFinite(parsedAfter) && parsedAfter > 0;
  let lastId = hasSeed ? Math.round(parsedAfter) : 0;
  let initialized = hasSeed;

  const levels = parseCsvParam(url.searchParams.get("level"));
  const scopes = parseCsvParam(url.searchParams.get("scope"));
  const q = url.searchParams.get("q") ?? undefined;

  const encoder = new TextEncoder();
  const abortController = new AbortController();
  let cancelled = false;

  const onRequestAbort = () => {
    cancelled = true;
    abortController.abort();
  };
  if (request.signal.aborted) {
    cancelled = true;
    abortController.abort();
  } else {
    request.signal.addEventListener("abort", onRequestAbort, { once: true });
  }

  const sleepAbortable = (ms: number): Promise<void> => {
    if (opts.sleep) {
      return opts.sleep(ms);
    }
    return new Promise<void>((resolve) => {
      if (cancelled || abortController.signal.aborted) {
        resolve();
        return;
      }
      const onAbort = () => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        abortController.signal.removeEventListener("abort", onAbort);
        resolve();
      }, ms);
      abortController.signal.addEventListener("abort", onAbort, { once: true });
    });
  };

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let elapsedMs = 0;
      let sincePingMs = 0;

      const write = (chunk: string): boolean => {
        if (cancelled) return false;
        try {
          controller.enqueue(encoder.encode(chunk));
          return true;
        } catch {
          cancelled = true;
          return false;
        }
      };

      try {
        if (!write("retry: 3000\n\n")) return;

        while (!cancelled && !request.signal.aborted) {
          const res = await queryLogs(env.DB, {
            after: initialized ? lastId : undefined,
            levels,
            scopes,
            q,
            limit: initialized ? 200 : 100,
          });
          initialized = true;

          if (cancelled || request.signal.aborted) break;

          for (const line of res.lines) {
            if (!write(`id: ${line.id}\nevent: line\ndata: ${JSON.stringify(line)}\n\n`)) {
              return;
            }
            lastId = line.id;
          }

          if (elapsedMs >= maxDurationMs) {
            break;
          }

          const stepMs = Math.min(pollIntervalMs, maxDurationMs - elapsedMs);
          if (stepMs <= 0) {
            break;
          }

          await sleepAbortable(stepMs);
          if (cancelled || request.signal.aborted) break;

          elapsedMs += stepMs;
          sincePingMs += stepMs;

          if (sincePingMs >= pingIntervalMs && elapsedMs < maxDurationMs) {
            if (!write(": ping\n\n")) return;
            sincePingMs = 0;
          }
        }
      } finally {
        request.signal.removeEventListener("abort", onRequestAbort);
        if (!cancelled) {
          try {
            controller.close();
          } catch {
            // Stream was already closed or cancelled by the client.
          }
        }
      }
    },
    cancel() {
      cancelled = true;
      abortController.abort();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "X-Robots-Tag": "noindex, nofollow",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "same-origin",
      "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
      "Permissions-Policy": "geolocation=(), camera=(), microphone=()",
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
    },
  });
}
