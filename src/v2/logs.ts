import type { LogLine } from "../contract/v2";
import type { Env } from "../types";

const VALID_LEVELS = new Set<LogLine["level"]>(["debug", "info", "warn", "error"]);

export interface QueryLogsParams {
  after?: number;
  levels?: string[];
  scopes?: string[];
  q?: string;
  limit?: number;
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

  const levels = (params.levels ?? [])
    .map((l) => l.toLowerCase())
    .filter((l) => VALID_LEVELS.has(l as LogLine["level"]));
  if (levels.length > 0) {
    where.push(`level IN (${levels.map(() => "?").join(", ")})`);
    binds.push(...levels);
  }

  const scopes = (params.scopes ?? [])
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 16);
  if (scopes.length > 0) {
    where.push(`scope IN (${scopes.map(() => "?").join(", ")})`);
    binds.push(...scopes);
  }

  const q = params.q?.trim();
  if (q) {
    where.push("instr(lower(msg), lower(?)) > 0");
    binds.push(q.slice(0, 256));
  }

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
