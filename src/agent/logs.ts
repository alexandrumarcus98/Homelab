import { jsonResponse } from "../auth";
import type { LogLine } from "../contract/v2";
import type { Env } from "../types";
import { parseNodesConfig, parseScopesConfig } from "../v2/config";
import { emptyNoContentResponse } from "./ingest-v2";

const MAX_LINES_PER_BATCH = 500;
const MAX_MSG_CHARS = 2048;
const VALID_LEVELS = new Set<LogLine["level"]>(["debug", "info", "warn", "error"]);

// D1's free plan allows 100,000 written rows a day (reset at 00:00 UTC) and each log line costs 4 (row + indexes).
// Past the first limit only warnings and errors are saved; past the second, nothing is.
const DAILY_LINES_ALL_LEVELS = 10_000;
const DAILY_LINES_MAX = 15_000;

/**
 * How many lines were saved today (UTC), from the gap between line ids.
 * Reads two rows; a COUNT(*) on every batch would use up the free daily reads.
 */
async function countLinesToday(env: Env, nowSec: number): Promise<number> {
  const dayStart = nowSec - (nowSec % 86_400);
  const row = await env.DB.prepare(
    `SELECT (SELECT id FROM log_lines WHERE ts >= ? ORDER BY ts ASC LIMIT 1) AS first_id,
            (SELECT id FROM log_lines ORDER BY id DESC LIMIT 1) AS last_id`,
  )
    .bind(dayStart)
    .first<{ first_id: number | null; last_id: number | null }>();
  if (row?.first_id == null || row.last_id == null) return 0;
  return Math.max(0, row.last_id - row.first_id + 1);
}

export async function handleIngestLogs(parsed: unknown, env: Env, nowSec: number): Promise<Response> {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return jsonResponse({ error: "Invalid log batch payload" }, 400);
  }
  const body = parsed as Record<string, unknown>;
  const primaryNodeId = (env.PRIMARY_NODE_ID || "vps").trim() || "vps";
  const nodeId = typeof body.node_id === "string" ? body.node_id.trim() : "";
  if (nodeId !== primaryNodeId) {
    return jsonResponse({ error: "Forbidden" }, 403);
  }

  if (!Array.isArray(body.lines)) {
    return jsonResponse({ error: "Missing lines array" }, 400);
  }

  const configuredScopes = parseScopesConfig(env.SCOPES_JSON);
  const validScopeIds = new Set(configuredScopes.map((s) => s.id));
  const nodeConfigs = parseNodesConfig(env.NODES_JSON, primaryNodeId);
  const primaryNodeCfg = nodeConfigs.find((n) => n.id === primaryNodeId);
  const fallbackScope = primaryNodeCfg?.scopes[0] || configuredScopes[0]?.id || primaryNodeId;

  const statements: D1PreparedStatement[] = [];
  let linesToday = body.lines.length > 0 ? await countLinesToday(env, nowSec) : 0;
  const save = (scope: string, unit: string, level: LogLine["level"], ts: number, msg: string) => {
    statements.push(
      env.DB.prepare("INSERT INTO log_lines (node_id, scope, unit, level, ts, msg) VALUES (?, ?, ?, ?, ?, ?)").bind(
        nodeId,
        scope,
        unit,
        level,
        ts,
        msg,
      ),
    );
    linesToday++;
  };

  for (const item of body.lines.slice(0, MAX_LINES_PER_BATCH)) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const rawMsg = typeof rec.msg === "string" ? rec.msg : "";
    if (!rawMsg) continue;

    const msg = rawMsg.slice(0, MAX_MSG_CHARS);
    const rawLevel = typeof rec.level === "string" ? rec.level.trim().toLowerCase() : "info";
    const level: LogLine["level"] = VALID_LEVELS.has(rawLevel as LogLine["level"])
      ? (rawLevel as LogLine["level"])
      : "info";

    const rawScope = typeof rec.scope === "string" ? rec.scope.trim().slice(0, 64) : "";
    const scope =
      validScopeIds.size > 0 ? (validScopeIds.has(rawScope) ? rawScope : fallbackScope) : rawScope || fallbackScope;

    const unit = typeof rec.unit === "string" && rec.unit.trim() ? rec.unit.trim().slice(0, 128) : "system";
    const ts =
      typeof rec.ts === "number" && Number.isFinite(rec.ts) && rec.ts > 0
        ? Math.min(nowSec, Math.round(rec.ts))
        : nowSec;

    if (linesToday >= DAILY_LINES_MAX) break;
    if (linesToday >= DAILY_LINES_ALL_LEVELS && level !== "warn" && level !== "error") continue;
    save(scope, unit, level, ts, msg);

    if (linesToday === DAILY_LINES_ALL_LEVELS) {
      save(
        fallbackScope,
        "log-limit",
        "warn",
        nowSec,
        "Daily log limit reached: only warnings and errors are saved until 00:00 UTC.",
      );
    } else if (linesToday === DAILY_LINES_MAX) {
      save(
        fallbackScope,
        "log-limit",
        "error",
        nowSec,
        "Daily log maximum reached: no logs are saved until 00:00 UTC.",
      );
    }
  }

  if (statements.length > 0) {
    await env.DB.batch(statements);
  }

  return emptyNoContentResponse();
}
