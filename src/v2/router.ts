import { handleActionsRoute } from "../actions/router";
import { getOverview } from "../api";
import { jsonResponse } from "../auth";
import type {
  BackupsInfo,
  DbStore,
  HomeDevicesSnapshot,
  Job,
  NetworkInfo,
  PendingUpdate,
  Section,
  SeedboxSnapshot,
  Unit,
} from "../contract/v2";
import { HOME_DEVICE_ID_RE, HOME_NODE_ID, HOME_SECTION, readDeviceHistory, readDevicesView } from "../home/devices";
import type { Env, OverviewResponse } from "../types";
import { createLogStreamResponse, parseCsvParam, parseLogVolumeRange, queryLogs, queryLogVolume } from "./logs";
import { readSection } from "./sections";
import { getSettingsView } from "./settings";
import { getNodeDetail, getSummary } from "./summary";

const NODE_DETAIL_RE = /^\/api\/v2\/nodes\/([a-zA-Z0-9_.-]+)$/;
const DEVICE_HISTORY_RE = /^\/api\/v2\/devices\/([a-f0-9]{8,32})\/history$/;

export async function handleV2Route(
  request: Request,
  url: URL,
  env: Env,
  viewerEmail: string,
  nowSec: number,
  isSameOriginPost: (req: Request, u: URL) => boolean,
  parseJsonBody: (
    req: Request,
    maxBytes: number,
  ) => Promise<{ ok: true; data: unknown } | { ok: false; status: number; error: string }>,
): Promise<Response | null> {
  if (!url.pathname.startsWith("/api/v2/")) {
    return null;
  }

  const actionsRes = await handleActionsRoute(request, url, env, viewerEmail, nowSec, isSameOriginPost, parseJsonBody);
  if (actionsRes) {
    return actionsRes;
  }

  if (request.method !== "GET") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  const primaryNodeId = (env.PRIMARY_NODE_ID || "vps").trim() || "vps";

  if (url.pathname === "/api/v2/summary") {
    const summary = await getSummary(env, viewerEmail, nowSec);
    return jsonResponse(summary);
  }

  const nodeMatch = NODE_DETAIL_RE.exec(url.pathname);
  if (nodeMatch) {
    const detail = await getNodeDetail(env, nodeMatch[1], nowSec);
    if (!detail) {
      return jsonResponse({ error: "Not found" }, 404);
    }
    return jsonResponse(detail);
  }

  if (url.pathname === "/api/v2/containers") {
    return jsonResponse(await readSection<Unit[]>(env.DB, primaryNodeId, "units", nowSec));
  }

  if (url.pathname === "/api/v2/network") {
    return jsonResponse(await readSection<NetworkInfo>(env.DB, primaryNodeId, "network", nowSec));
  }

  if (url.pathname === "/api/v2/seedbox") {
    return jsonResponse(await readSection<SeedboxSnapshot>(env.DB, primaryNodeId, "seedbox", nowSec));
  }

  if (url.pathname === "/api/v2/backups") {
    const section = await readSection<BackupsInfo>(env.DB, primaryNodeId, "backups", nowSec);
    const d1Store: DbStore = {
      name: "D1",
      nodeId: "edge",
      engine: "d1",
      sizeBytes: null,
      lastCheckAt: nowSec,
      checkOk: true,
    };
    const merged: Section<BackupsInfo> = section.data
      ? {
          ...section,
          data: {
            ...section.data,
            databases: [...section.data.databases, d1Store],
          },
        }
      : section;
    return jsonResponse(merged);
  }

  if (url.pathname === "/api/v2/devices") {
    // Devices change slowly and the agent reports every minute; call it stale after 10 minutes.
    const section = await readSection<HomeDevicesSnapshot>(env.DB, HOME_NODE_ID, HOME_SECTION, nowSec, 600);
    return jsonResponse(await readDevicesView(env.DB, section, nowSec));
  }

  const deviceMatch = DEVICE_HISTORY_RE.exec(url.pathname);
  if (deviceMatch) {
    const id = deviceMatch[1];
    const history = HOME_DEVICE_ID_RE.test(id) ? await readDeviceHistory(env.DB, id, nowSec) : null;
    if (!history) {
      return jsonResponse({ error: "Not found" }, 404);
    }
    return jsonResponse(history);
  }

  if (url.pathname === "/api/v2/jobs") {
    const [section, rawOverview] = await Promise.all([
      readSection<Job[]>(env.DB, primaryNodeId, "jobs", nowSec),
      getOverview(env, viewerEmail, nowSec),
    ]);
    const overview = rawOverview as unknown as OverviewResponse;

    const hcJobs: Job[] = overview.healthchecks.checks.map((c) => {
      const lastMs = c.lastPing ? Date.parse(c.lastPing) : Number.NaN;
      const nextMs = c.nextPing ? Date.parse(c.nextPing) : Number.NaN;
      const statusLower = c.status.toLowerCase();
      return {
        id: `hc:${c.slug}`,
        name: c.name,
        nodeId: "edge",
        kind: "healthcheck",
        schedule: `grace ${Math.round(c.graceSec / 60)}m`,
        nextRunAt: Number.isFinite(nextMs) ? Math.floor(nextMs / 1000) : null,
        lastRunAt: Number.isFinite(lastMs) ? Math.floor(lastMs / 1000) : null,
        lastExit: statusLower === "up" || statusLower === "new" ? 0 : statusLower === "down" ? 1 : null,
        lastDurationSec: null,
        lastOutput: null,
        runnable: false,
      };
    });

    if (section.data) {
      return jsonResponse({
        ...section,
        data: [...section.data, ...hcJobs],
      });
    }
    if (hcJobs.length > 0) {
      return jsonResponse({
        available: true,
        updatedAt: overview.healthchecks.updatedAt,
        data: hcJobs,
      });
    }
    return jsonResponse(section);
  }

  if (url.pathname === "/api/v2/updates") {
    return jsonResponse(await readSection<PendingUpdate[]>(env.DB, primaryNodeId, "updates", nowSec));
  }

  if (url.pathname === "/api/v2/settings") {
    return jsonResponse(await getSettingsView(env, viewerEmail, nowSec));
  }

  if (url.pathname === "/api/v2/logs") {
    const rawAfter = url.searchParams.get("after")?.trim();
    const afterNum = rawAfter ? Number(rawAfter) : Number.NaN;
    const rawLimit = Number(url.searchParams.get("limit") || "100");
    const rawSince = url.searchParams.get("since")?.trim();
    const rawUntil = url.searchParams.get("until")?.trim();
    const since = rawSince ? Number(rawSince) : Number.NaN;
    const until = rawUntil ? Number(rawUntil) : Number.NaN;
    const result = await queryLogs(env.DB, {
      since: Number.isFinite(since) ? since : undefined,
      until: Number.isFinite(until) ? until : undefined,
      after: Number.isFinite(afterNum) ? afterNum : undefined,
      levels: parseCsvParam(url.searchParams.get("level")),
      scopes: parseCsvParam(url.searchParams.get("scope")),
      q: url.searchParams.get("q") ?? undefined,
      limit: Number.isFinite(rawLimit) ? rawLimit : 100,
    });
    return jsonResponse(result);
  }

  if (url.pathname === "/api/v2/logs/volume") {
    const range = parseLogVolumeRange(url.searchParams.get("range"));
    if (!range) {
      return jsonResponse({ error: "range must be 1h, 6h or 24h" }, 400);
    }
    return jsonResponse(
      await queryLogVolume(env.DB, {
        range,
        nowSec,
        scopes: parseCsvParam(url.searchParams.get("scope")),
        q: url.searchParams.get("q") ?? undefined,
      }),
    );
  }

  if (url.pathname === "/api/v2/logs/stream") {
    return createLogStreamResponse(request, url, env);
  }

  return jsonResponse({ error: "Not found" }, 404);
}
