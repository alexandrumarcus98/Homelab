import { getOverview } from "../api";
import type { BackupsInfo, Health, NodeDetail, NodeSummary, SeedboxSnapshot, Summary, Unit } from "../contract/v2";
import { type Env, NODE_STALE_SEC, type NodeStatus, type OverviewResponse, type ProbeSummary } from "../types";
import { type NodeConfig, parseMuuviesUrl, parseNodesConfig, parseScopesConfig } from "./config";
import { readSection } from "./sections";

const HEALTH_RANK: Record<Health, number> = { fail: 0, warn: 1, unknown: 2, ok: 3 };

function worstHealth(a: Health, b: Health): Health {
  return HEALTH_RANK[a] <= HEALTH_RANK[b] ? a : b;
}

function statusStringToHealth(raw: string): Health {
  const s = raw.trim().toLowerCase();
  if (s === "ok" || s === "up" || s === "healthy") return "ok";
  if (s === "warn" || s === "degraded") return "warn";
  if (s === "fail" || s === "down" || s === "critical") return "fail";
  return "unknown";
}

function evaluateNode(
  cfg: NodeConfig,
  probesById: Map<string, ProbeSummary>,
  nodesById: Map<string, NodeStatus>,
  nowSec: number,
): NodeSummary {
  let health: Health = "unknown";
  let latencyMs: number | null = null;
  let lastSeenAt: number | null = null;
  const details: string[] = [];

  if (cfg.source.probe) {
    const p = probesById.get(cfg.source.probe);
    if (p?.latest) {
      const pHealth: Health = p.latest.ok ? (p.latest.latencyMs > 300 ? "warn" : "ok") : "fail";
      health = health === "unknown" ? pHealth : worstHealth(health, pHealth);
      latencyMs = p.latest.latencyMs;
      lastSeenAt = lastSeenAt === null ? p.latest.checkedAt : Math.max(lastSeenAt, p.latest.checkedAt);
      details.push(p.latest.ok ? `HTTP ${p.latest.statusCode}` : `Probe ${p.latest.error || p.latest.statusCode}`);
    }
  }

  if (cfg.source.heartbeat) {
    const hb = nodesById.get(cfg.source.heartbeat);
    if (hb) {
      const stale = hb.stale || nowSec - hb.createdAt > NODE_STALE_SEC;
      const hbHealth: Health = stale ? "fail" : statusStringToHealth(hb.status);
      health = health === "unknown" ? hbHealth : worstHealth(health, hbHealth);
      lastSeenAt = lastSeenAt === null ? hb.createdAt : Math.max(lastSeenAt, hb.createdAt);
      details.push(stale ? "Heartbeat stale" : `Heartbeat ${hb.status}`);
    }
  }

  return {
    id: cfg.id,
    label: cfg.label,
    kind: cfg.kind,
    scopes: cfg.scopes,
    health,
    latencyMs,
    detail: details.length > 0 ? details.join(" · ") : "No telemetry reported yet",
    lastSeenAt,
  };
}

export async function getSummary(env: Env, viewerEmail: string, nowSec: number): Promise<Summary> {
  const primaryNodeId = (env.PRIMARY_NODE_ID || "vps").trim() || "vps";
  const [rawOverview, backupsSec, seedboxSec, logStats] = await Promise.all([
    getOverview(env, viewerEmail, nowSec),
    readSection<BackupsInfo>(env.DB, primaryNodeId, "backups", nowSec),
    readSection<SeedboxSnapshot>(env.DB, primaryNodeId, "seedbox", nowSec),
    env.DB.prepare(
      `SELECT
         SUM(CASE WHEN ts >= ? THEN 1 ELSE 0 END) AS recent_5m,
         SUM(CASE WHEN ts >= ? AND level IN ('warn', 'error') THEN 1 ELSE 0 END) AS warn_1h,
         MAX(ts) AS latest_ts
       FROM log_lines`,
    )
      .bind(nowSec - 300, nowSec - 3600)
      .first<{ recent_5m: number | null; warn_1h: number | null; latest_ts: number | null }>(),
  ]);
  const overview = rawOverview as unknown as OverviewResponse;

  const probesById = new Map(overview.probes.map((p) => [p.id, p]));
  const nodesById = new Map(overview.nodes.map((n) => [n.nodeId, n]));
  if (overview.vps && !nodesById.has(overview.vps.nodeId)) {
    nodesById.set(overview.vps.nodeId, overview.vps);
  }

  const nodeConfigs = parseNodesConfig(env.NODES_JSON, primaryNodeId);
  const nodes = nodeConfigs.map((cfg) => evaluateNode(cfg, probesById, nodesById, nowSec));
  const up = nodes.filter((n) => n.health === "ok" || n.health === "warn").length;
  const total = nodes.length;

  const incidentsOpen = overview.incidents.filter((i) => i.status === "open").length;
  const headline =
    incidentsOpen > 0
      ? `${incidentsOpen} open ${incidentsOpen === 1 ? "incident" : "incidents"} requiring attention.`
      : up === total
        ? "All monitored nodes reporting healthy."
        : `${total - up} of ${total} nodes currently degraded or unreachable.`;

  const cfDays = overview.cfAnalytics.days;
  const latestCf = cfDays.length > 0 ? cfDays[cfDays.length - 1] : null;
  const probeLatencies = overview.probes
    .map((p) => p.avgMs24h ?? p.latest?.latencyMs ?? null)
    .filter((n): n is number => typeof n === "number" && Number.isFinite(n));
  const p95Ms = probeLatencies.length > 0 ? Math.round(Math.max(...probeLatencies)) : null;

  const traffic: Summary["traffic"] = latestCf
    ? {
        available: true,
        updatedAt: overview.cfAnalytics.updatedAt,
        data: {
          requestsPerHour: Math.round(latestCf.requests / 24),
          p95Ms,
          errors5xx: 0,
        },
      }
    : {
        available: false,
        updatedAt: overview.cfAnalytics.updatedAt,
        data: null,
        reason: "no_agent",
      };

  const hasLogs = Boolean(logStats?.latest_ts);
  const logs: Summary["logs"] = hasLogs
    ? {
        available: true,
        updatedAt: logStats?.latest_ts ?? null,
        data: {
          linesPerMin: Math.round(((logStats?.recent_5m ?? 0) / 5) * 10) / 10,
          warn1h: logStats?.warn_1h ?? 0,
        },
      }
    : {
        available: false,
        updatedAt: null,
        data: null,
        reason: "no_agent",
      };

  const latestRestic = backupsSec.data?.restic[0]?.time ?? null;
  const vpsDiskUsedPct = overview.vps?.diskPct ?? null;
  const seedboxFreeBytes = seedboxSec.data?.freeBytes ?? null;
  const backupsAvailable = backupsSec.available || vpsDiskUsedPct !== null || seedboxFreeBytes !== null;
  const backups: Summary["backups"] = backupsAvailable
    ? {
        available: true,
        updatedAt: backupsSec.updatedAt ?? overview.vps?.createdAt ?? seedboxSec.updatedAt ?? null,
        data: {
          lastSnapshotAt: latestRestic,
          vpsDiskUsedPct,
          seedboxFreeBytes,
        },
      }
    : {
        available: false,
        updatedAt: null,
        data: null,
        reason: backupsSec.reason ?? "no_agent",
      };

  return {
    generatedAt: nowSec,
    viewer: { email: viewerEmail },
    status: { up, total },
    headline,
    nodes,
    scopes: parseScopesConfig(env.SCOPES_JSON),
    traffic,
    logs,
    backups,
    incidentsOpen,
    links: { muuviesUrl: parseMuuviesUrl(env.MUUVIES_URL) },
  };
}

export async function getNodeDetail(env: Env, id: string, nowSec: number): Promise<NodeDetail | null> {
  const primaryNodeId = (env.PRIMARY_NODE_ID || "vps").trim() || "vps";
  const nodeConfigs = parseNodesConfig(env.NODES_JSON, primaryNodeId);
  const cfg = nodeConfigs.find((n) => n.id === id);
  if (!cfg) return null;

  const [rawOverview, unitsSec] = await Promise.all([
    getOverview(env, "system", nowSec),
    readSection<Unit[]>(env.DB, primaryNodeId, "units", nowSec),
  ]);
  const overview = rawOverview as unknown as OverviewResponse;

  const probesById = new Map(overview.probes.map((p) => [p.id, p]));
  const nodesById = new Map(overview.nodes.map((n) => [n.nodeId, n]));
  if (overview.vps && !nodesById.has(overview.vps.nodeId)) {
    nodesById.set(overview.vps.nodeId, overview.vps);
  }

  const base = evaluateNode(cfg, probesById, nodesById, nowSec);
  const meters: NodeDetail["meters"] = [];
  const facts: NodeDetail["facts"] = [];

  const hb = cfg.source.heartbeat ? nodesById.get(cfg.source.heartbeat) : undefined;
  if (hb) {
    if (hb.diskPct !== null) {
      meters.push({ key: "disk", label: "Root disk", value: hb.diskPct, max: 100, unit: "%" });
    }
    if (hb.memAvailMb !== null && hb.memTotalMb !== null && hb.memTotalMb > 0) {
      const usedMb = Math.max(0, hb.memTotalMb - hb.memAvailMb);
      meters.push({
        key: "mem",
        label: "Memory",
        value: Math.round(usedMb),
        max: Math.round(hb.memTotalMb),
        unit: "MiB",
      });
    }
    if (hb.hostname) {
      facts.push({ label: "Host", value: hb.hostname });
    }
    facts.push({ label: "Status", value: hb.status });
  }

  const probe = cfg.source.probe ? probesById.get(cfg.source.probe) : undefined;
  if (probe?.uptime24h !== null && probe?.uptime24h !== undefined) {
    facts.push({ label: "24h uptime", value: `${probe.uptime24h.toFixed(2)}%` });
  }

  const actions: NodeDetail["actions"] = [];
  for (const unit of unitsSec.data ?? []) {
    if (unit.nodeId === cfg.id && unit.actions.includes("container.restart")) {
      actions.push({
        kind: "container.restart",
        target: unit.name,
        label: `Restart ${unit.name}`,
      });
    }
  }

  return {
    ...base,
    meters,
    facts,
    actions,
  };
}
