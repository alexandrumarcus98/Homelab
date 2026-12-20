import { completeCommand, pollAgentCommands } from "./agent/commands";
import { handleIngestV2, MAX_AGENT_BODY_BYTES } from "./agent/ingest-v2";
import { handleIngestLogs } from "./agent/logs";
import { getDbTables, getHistory, getIncidentsList, getOverview } from "./api";
import { jsonResponse, verifyAgentAuth, verifyHomeAuth, verifyIngestAuth, verifyUserAccess } from "./auth";
import { runScheduledTasks, tryAcquireManualCronCooldown } from "./cron";
import { handleIngestDevices, MAX_HOME_BODY_BYTES } from "./home/devices";
import { handleIngest, parseAllowedNodeIds } from "./ingest";
import type { Env } from "./types";
import { handleV2Route } from "./v2/router";

function isSameOriginPost(request: Request, url: URL): boolean {
  const secFetchSite = request.headers.get("sec-fetch-site");
  if (secFetchSite && secFetchSite !== "same-origin") {
    return false;
  }
  const origin = request.headers.get("origin");
  if (origin) {
    try {
      return new URL(origin).origin === url.origin;
    } catch {
      return false;
    }
  }
  return secFetchSite === "same-origin";
}

const MAX_INGEST_BODY_BYTES = 65_536;
const AGENT_RESULT_RE = /^\/api\/agent\/commands\/([a-zA-Z0-9-]+)\/result$/;

async function readBodyUpTo(request: Request, limit: number): Promise<string | null> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

async function parseJsonBody(
  request: Request,
  maxBytes = MAX_INGEST_BODY_BYTES,
): Promise<{ ok: true; data: unknown } | { ok: false; status: number; error: string }> {
  const contentLength = request.headers.get("content-length");
  if (contentLength !== null) {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > maxBytes) {
      return { ok: false, status: 413, error: "Payload too large" };
    }
  }
  try {
    const raw = await readBodyUpTo(request, maxBytes);
    if (raw === null) {
      return { ok: false, status: 413, error: "Payload too large" };
    }
    return { ok: true, data: JSON.parse(raw) as unknown };
  } catch {
    return { ok: false, status: 400, error: "Invalid JSON body" };
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      const url = new URL(request.url);
      const nowSec = Math.floor(Date.now() / 1000);

      // 1a. v1 watchdog & remote probe ingest (CF_INGEST_ACCESS_AUD + INGEST_BEARER_TOKEN).
      if (url.pathname === "/api/ingest/vps" || url.pathname === "/api/ingest/node") {
        const auth = await verifyIngestAuth(request, env);
        if (!auth.ok) {
          return jsonResponse({ error: auth.error }, auth.status);
        }
        if (request.method !== "POST") {
          return jsonResponse({ error: "Method not allowed" }, 405);
        }
        const parsed = await parseJsonBody(request, MAX_INGEST_BODY_BYTES);
        if (!parsed.ok) {
          return jsonResponse({ error: parsed.error }, parsed.status);
        }
        const primaryNodeId = (env.PRIMARY_NODE_ID || "vps").trim() || "vps";
        const defaultNode = url.pathname.endsWith("/vps") ? primaryNodeId : "node";
        const allowedNodeIds = parseAllowedNodeIds(env.HEARTBEAT_NODES_JSON, primaryNodeId);
        const result = await handleIngest(env.DB, parsed.data, defaultNode, nowSec, allowedNodeIds);
        if (!result.ok) {
          return jsonResponse({ error: result.error }, result.status ?? 400);
        }
        return jsonResponse({ ok: true, nodeId: result.nodeId, status: result.status, recordedAt: nowSec }, 202);
      }

      // 1a2. Home-network agent: device snapshots (CF_INGEST_ACCESS_AUD + dedicated HOME_BEARER_TOKEN).
      if (url.pathname === "/api/ingest/devices") {
        const auth = await verifyHomeAuth(request, env);
        if (!auth.ok) {
          return jsonResponse({ error: auth.error }, auth.status);
        }
        if (request.method !== "POST") {
          return jsonResponse({ error: "Method not allowed" }, 405);
        }
        const parsed = await parseJsonBody(request, MAX_HOME_BODY_BYTES);
        if (!parsed.ok) {
          return jsonResponse({ error: parsed.error }, parsed.status);
        }
        return handleIngestDevices(parsed.data, env, nowSec);
      }

      // 1b. VPS ops-agent v2 ingest, log shipping, and command channel (CF_INGEST_ACCESS_AUD + dedicated AGENT_BEARER_TOKEN).
      if (url.pathname.startsWith("/api/ingest/") || url.pathname.startsWith("/api/agent/")) {
        const auth = await verifyAgentAuth(request, env);
        if (!auth.ok) {
          return jsonResponse({ error: auth.error }, auth.status);
        }

        if (url.pathname === "/api/ingest/v2") {
          if (request.method !== "POST") {
            return jsonResponse({ error: "Method not allowed" }, 405);
          }
          const parsed = await parseJsonBody(request, MAX_AGENT_BODY_BYTES);
          if (!parsed.ok) {
            return jsonResponse({ error: parsed.error }, parsed.status);
          }
          return handleIngestV2(parsed.data, env, nowSec);
        }

        if (url.pathname === "/api/ingest/logs") {
          if (request.method !== "POST") {
            return jsonResponse({ error: "Method not allowed" }, 405);
          }
          const parsed = await parseJsonBody(request, MAX_AGENT_BODY_BYTES);
          if (!parsed.ok) {
            return jsonResponse({ error: parsed.error }, parsed.status);
          }
          return handleIngestLogs(parsed.data, env, nowSec);
        }

        if (url.pathname === "/api/agent/commands") {
          if (request.method !== "GET") {
            return jsonResponse({ error: "Method not allowed" }, 405);
          }
          const rawWait = Number(url.searchParams.get("wait") || "0");
          const commands = await pollAgentCommands(env.DB, rawWait, () => Math.floor(Date.now() / 1000));
          return jsonResponse(commands);
        }

        const resultMatch = AGENT_RESULT_RE.exec(url.pathname);
        if (resultMatch) {
          if (request.method !== "POST") {
            return jsonResponse({ error: "Method not allowed" }, 405);
          }
          const parsed = await parseJsonBody(request, 32_768);
          if (!parsed.ok) {
            return jsonResponse({ error: parsed.error }, parsed.status);
          }
          return completeCommand(env.DB, resultMatch[1], parsed.data, nowSec);
        }

        return jsonResponse({ error: "Not found" }, 404);
      }

      // 2. Human user routes (CF_ACCESS_AUD + ALLOWED_EMAILS).
      if (url.pathname.startsWith("/api/")) {
        const user = await verifyUserAccess(request, env);
        if (!user.ok) {
          const body =
            user.status === 403 && url.pathname.startsWith("/api/v2/")
              ? { error: user.error, code: "SESSION_EXPIRED" }
              : { error: user.error };
          return jsonResponse(body, user.status);
        }

        const v2Response = await handleV2Route(request, url, env, user.email, nowSec, isSameOriginPost, parseJsonBody);
        if (v2Response) {
          return v2Response;
        }

        if (url.pathname === "/api/overview" && request.method === "GET") {
          const overview = await getOverview(env, user.email, nowSec);
          return jsonResponse(overview);
        }

        if (url.pathname === "/api/history" && request.method === "GET") {
          const range = url.searchParams.get("range") === "7d" ? "7d" : "24h";
          const includeProbes = url.searchParams.get("includeProbes") === "1";
          const primaryNodeId = (env.PRIMARY_NODE_ID || "vps").trim() || "vps";
          const history = await getHistory(env.DB, range, nowSec, includeProbes, primaryNodeId);
          return jsonResponse(history);
        }

        if (url.pathname === "/api/db/tables" && request.method === "GET") {
          const table = url.searchParams.get("table");
          const limitParam = Number(url.searchParams.get("limit") || "50");
          const dbInfo = await getDbTables(env.DB, table, Number.isFinite(limitParam) ? limitParam : 50);
          return jsonResponse(dbInfo);
        }

        if (url.pathname === "/api/incidents" && request.method === "GET") {
          const rawStatus = url.searchParams.get("status");
          const statusFilter = rawStatus === "open" || rawStatus === "resolved" ? rawStatus : "all";
          const limitParam = Number(url.searchParams.get("limit") || "100");
          const list = await getIncidentsList(env.DB, statusFilter, Number.isFinite(limitParam) ? limitParam : 100);
          return jsonResponse(list);
        }

        if (url.pathname === "/api/cron/run" && request.method === "POST") {
          if (!isSameOriginPost(request, url)) {
            console.warn("auth_denied code=CSRF_ORIGIN_MISMATCH");
            return jsonResponse({ error: "Forbidden" }, 403);
          }
          const cooldown = await tryAcquireManualCronCooldown(env.DB, nowSec);
          if (!cooldown.allowed) {
            return jsonResponse(
              {
                error: `Manual probe cooldown active; retry in ${cooldown.retryAfterSec}s`,
                retryAfterSec: cooldown.retryAfterSec,
              },
              429,
              { "Retry-After": String(cooldown.retryAfterSec) },
            );
          }
          await runScheduledTasks(env, nowSec, true);
          const overview = await getOverview(env, user.email, nowSec, true);
          return jsonResponse(overview);
        }

        return jsonResponse({ error: "Not found" }, 404);
      }

      // 3. Static SPA assets.
      return env.ASSETS.fetch(request);
    } catch (err) {
      console.error("Unhandled worker error:", err instanceof Error ? err.message : "Unknown error");
      return jsonResponse({ error: "Internal server error" }, 500);
    }
  },

  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    const nowSec = Math.floor(Date.now() / 1000);
    ctx.waitUntil(runScheduledTasks(env, nowSec, false));
  },
};
