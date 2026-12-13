import type { DashboardConfig, OverviewResponse } from "@/app/v1-types";
import { fmtAgeMin, fmtRelIso, probeName, type Tone, tone } from "./format";

export interface IssueItem {
  t: Tone;
  text: string;
  href: string;
}

export const DEFAULT_CONFIG: DashboardConfig = {
  dashboardName: "Edge Ops",
  primaryNodeId: "vps",
  auxContainersLabel: "Aux containers",
  backupLabels: {
    primary: "Off-site backup",
    app: "App snapshot",
    sync: "Remote sync",
  },
  links: [],
};

export function getConfig(ov: Partial<OverviewResponse> | null | undefined): DashboardConfig {
  const c = ov?.config ?? ({} as Partial<DashboardConfig>);
  return {
    dashboardName:
      typeof c.dashboardName === "string" && c.dashboardName.trim()
        ? c.dashboardName.trim()
        : DEFAULT_CONFIG.dashboardName,
    primaryNodeId:
      typeof c.primaryNodeId === "string" && c.primaryNodeId.trim()
        ? c.primaryNodeId.trim()
        : DEFAULT_CONFIG.primaryNodeId,
    auxContainersLabel:
      typeof c.auxContainersLabel === "string" && c.auxContainersLabel.trim()
        ? c.auxContainersLabel.trim()
        : DEFAULT_CONFIG.auxContainersLabel,
    backupLabels: {
      primary: c.backupLabels?.primary || DEFAULT_CONFIG.backupLabels.primary,
      app: c.backupLabels?.app || DEFAULT_CONFIG.backupLabels.app,
      sync: c.backupLabels?.sync || DEFAULT_CONFIG.backupLabels.sync,
    },
    links: Array.isArray(c.links) ? c.links : DEFAULT_CONFIG.links,
  };
}

export const THRESHOLDS = {
  diskWarn: 80,
  diskFail: 90,
  memAvailWarnMb: 1000,
  staleMin: 35,
  backupPrimaryWarnH: 26,
  backupAppWarnH: 26,
  backupSyncWarnH: 26,
  latencyWarnMs: 300,
};

export const RANK: Record<Tone, number> = { fail: 0, warn: 1, muted: 2, ok: 3 };

export const worse = (a: Tone, b: Tone): Tone => ((RANK[a] ?? 2) <= (RANK[b] ?? 2) ? a : b);

export function collectIssues(ov: OverviewResponse): IssueItem[] {
  const cfg = getConfig(ov);
  const out: IssueItem[] = [];
  const covered = new Set<string>();

  for (const p of ov.probes || []) {
    if (!p.latest) continue;
    const name = probeName(p);
    if (!p.latest.ok) {
      covered.add(`probe:${p.id}`);
      out.push({
        t: "fail",
        text: `${name} is down (${p.latest.statusCode || p.latest.error || "unreachable"})`,
        href: "#endpoints",
      });
    } else if (p.latest.latencyMs > THRESHOLDS.latencyWarnMs) {
      out.push({ t: "warn", text: `${name} is slow: ${p.latest.latencyMs} ms`, href: "#endpoints" });
    }
  }

  for (const n of (ov.nodes || []).filter((x) => x.nodeId !== cfg.primaryNodeId)) {
    if (n.stale || (n.ageMinutes != null && n.ageMinutes > THRESHOLDS.staleMin)) {
      covered.add(`${n.nodeId}:heartbeat`);
      out.push({ t: "warn", text: `${n.nodeId} heartbeat is ${fmtAgeMin(n.ageMinutes)}`, href: "#endpoints" });
    } else if (tone(n.status) !== "ok") {
      covered.add(`watchdog:${n.nodeId}`);
      out.push({ t: tone(n.status), text: `${n.nodeId} reports ${n.status}`, href: "#endpoints" });
    }
  }

  const hcChecks = ov.healthchecks?.checks || [];
  const hcWarned = (label: string): boolean => {
    const token = String(label ?? "")
      .trim()
      .toLowerCase()
      .split(/\s+/)[0];
    return (
      Boolean(token) &&
      hcChecks.some(
        (c) =>
          tone(c.status) !== "ok" &&
          String(c.name ?? "")
            .toLowerCase()
            .includes(token),
      )
    );
  };

  const v = ov.vps;
  if (!v) {
    out.push({ t: "warn", text: "No host telemetry received yet", href: "#vps" });
  } else {
    const vpsStart = out.length;
    if (v.stale || (v.ageMinutes != null && v.ageMinutes > THRESHOLDS.staleMin)) {
      covered.add(`${v.nodeId || cfg.primaryNodeId}:heartbeat`);
      out.push({ t: "warn", text: `Host last reported ${fmtAgeMin(v.ageMinutes)}`, href: "#vps" });
    }
    if (v.diskPct != null && v.diskPct >= THRESHOLDS.diskWarn) {
      out.push({
        t: v.diskPct >= THRESHOLDS.diskFail ? "fail" : "warn",
        text: `Host root disk at ${v.diskPct}%`,
        href: "#vps",
      });
    }
    if (v.memAvailMb != null && v.memAvailMb < THRESHOLDS.memAvailWarnMb) {
      out.push({ t: "warn", text: `Host memory low: ${v.memAvailMb} MiB free`, href: "#vps" });
    }
    for (const c of v.containers || []) {
      if (!c.healthy) {
        out.push({ t: "fail", text: `Container ${c.name}: ${c.status}`, href: "#vps" });
      }
    }
    for (const p of v.ports || []) {
      if (!p.open) {
        out.push({ t: "fail", text: `Tunnel port ${p.port} (${p.label}) closed`, href: "#vps" });
      }
    }
    if (
      v.backupPrimaryAgeH != null &&
      v.backupPrimaryAgeH > THRESHOLDS.backupPrimaryWarnH &&
      !hcWarned(cfg.backupLabels.primary)
    ) {
      out.push({
        t: "warn",
        text: `${cfg.backupLabels.primary} is ${fmtAgeMin(v.backupPrimaryAgeH * 60)}`,
        href: "#backups",
      });
    }
    if (v.backupAppAgeH != null && v.backupAppAgeH > THRESHOLDS.backupAppWarnH && !hcWarned(cfg.backupLabels.app)) {
      out.push({ t: "warn", text: `${cfg.backupLabels.app} is ${fmtAgeMin(v.backupAppAgeH * 60)}`, href: "#backups" });
    }
    if (v.backupSyncAgeH != null && v.backupSyncAgeH > THRESHOLDS.backupSyncWarnH && !hcWarned(cfg.backupLabels.sync)) {
      out.push({
        t: "warn",
        text: `${cfg.backupLabels.sync} is ${fmtAgeMin(v.backupSyncAgeH * 60)}`,
        href: "#backups",
      });
    }
    const vpsTone = tone(v.status);
    const specificWorst = out.slice(vpsStart).reduce<Tone>((acc, i) => worse(acc, i.t), "ok");
    if (vpsTone !== "ok") {
      covered.add(`watchdog:${v.nodeId || cfg.primaryNodeId}`);
      if (worse(specificWorst, vpsTone) !== specificWorst) {
        out.push({ t: vpsTone, text: `Host watchdog reports ${v.status}`, href: "#vps" });
      }
    }
  }

  for (const c of hcChecks) {
    if (tone(c.status) === "fail") covered.add("healthchecks:down");
    if (tone(c.status) !== "ok") {
      out.push({ t: tone(c.status), text: `${c.name} is late: last ping ${fmtRelIso(c.lastPing)}`, href: "#backups" });
    }
  }

  for (const i of ov.incidents || []) {
    if (i.status !== "open" || covered.has(i.source)) continue;
    covered.add(i.source);
    out.push({ t: tone(i.severity) === "fail" ? "fail" : "warn", text: i.title, href: "#incidents" });
  }

  const serverTone = tone(ov.overallStatus);
  if (serverTone === "fail" || serverTone === "warn") {
    const worst = out.reduce<Tone>((acc, i) => worse(acc, i.t), "ok");
    if (worse(worst, serverTone) !== worst) {
      out.push({ t: serverTone, text: `Server reports overall ${ov.overallStatus}`, href: "#incidents" });
    }
  }

  return out.sort((a, b) => (RANK[a.t] ?? 2) - (RANK[b.t] ?? 2));
}
