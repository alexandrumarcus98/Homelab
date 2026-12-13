import { jsonResponse } from "../auth";
import type { LogLine } from "../contract/v2";
import type { Env } from "../types";
import { parseNodesConfig, parseScopesConfig } from "../v2/config";
import { emptyNoContentResponse } from "./ingest-v2";

const MAX_LINES_PER_BATCH = 500;
const MAX_MSG_CHARS = 2048;
const VALID_LEVELS = new Set<LogLine["level"]>(["debug", "info", "warn", "error"]);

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
  }

  if (statements.length > 0) {
    await env.DB.batch(statements);
  }

  return emptyNoContentResponse();
}
