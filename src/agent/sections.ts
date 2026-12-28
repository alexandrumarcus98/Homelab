import {
  ACTION_RULES,
  type ActionKind,
  type AgentSnapshotV2,
  type BackupCopy,
  type BackupsInfo,
  type BoothUser,
  type CertInfo,
  type DbStore,
  type Fail2banJail,
  type FirewallRule,
  type Health,
  type HostUser,
  type Job,
  type MaintenanceSummary,
  type NetworkInfo,
  type PendingUpdate,
  type QueueItem,
  type ResticSnapshot,
  type SeedboxSnapshot,
  type ServiceHealth,
  type Unit,
  type WgPeer,
} from "../contract/v2";

export type SectionName = keyof AgentSnapshotV2["sections"];

export const VALID_SECTION_NAMES: readonly SectionName[] = [
  "units",
  "network",
  "backups",
  "jobs",
  "updates",
  "seedbox",
  "host_users",
  "booth_users",
] as const;

const VALID_HEALTH = new Set<Health>(["ok", "warn", "fail", "unknown"]);
const VALID_UNIT_RUNTIME = new Set<Unit["runtime"]>(["docker", "systemd"]);
const VALID_UNIT_STATE = new Set<Unit["state"]>(["running", "exited", "restarting", "paused", "unknown"]);
const VALID_FW_PROTO = new Set<FirewallRule["proto"]>(["tcp", "udp", "any"]);
const VALID_FW_ACTION = new Set<FirewallRule["action"]>(["allow", "limit", "deny"]);
const VALID_FW_DEFAULT = new Set<"deny" | "allow" | "reject">(["deny", "allow", "reject"]);
const VALID_QUEUE_STATE = new Set<QueueItem["state"]>([
  "downloading",
  "seeding",
  "completed",
  "paused",
  "stalled",
  "queued",
  "error",
]);
const VALID_DB_ENGINE = new Set<DbStore["engine"]>(["sqlite", "d1"]);
const VALID_JOB_KIND = new Set<Job["kind"]>(["cron", "systemd-timer", "healthcheck"]);
const VALID_UPDATE_KIND = new Set<PendingUpdate["kind"]>(["security", "package", "container", "runtime"]);
const VALID_BOOTH_ROLE = new Set<BoothUser["role"]>(["admin", "user"]);

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function cleanStr(v: unknown, maxLen = 256): string {
  if (typeof v !== "string") return "";
  return v.trim().slice(0, maxLen);
}

function cleanStrOrNull(v: unknown, maxLen = 256): string | null {
  if (typeof v !== "string") return null;
  const trimmed = v.trim();
  return trimmed ? trimmed.slice(0, maxLen) : null;
}

export function finiteOrNull(v: unknown, min = -1e15, max = 1e15): number | null {
  if (typeof v !== "number" || !Number.isFinite(v)) return null;
  return Math.min(max, Math.max(min, v));
}

function nonNegNum(v: unknown, max = 1e15): number {
  return finiteOrNull(v, 0, max) ?? 0;
}

function nonNegInt(v: unknown, max = 1e15): number {
  return Math.round(nonNegNum(v, max));
}

function nonNegIntOrNull(v: unknown, max = 1e15): number | null {
  const n = finiteOrNull(v, 0, max);
  return n === null ? null : Math.round(n);
}

function isActionKind(v: unknown): v is ActionKind {
  return typeof v === "string" && Object.hasOwn(ACTION_RULES, v);
}

function validateUnits(raw: unknown): Unit[] | null {
  if (!Array.isArray(raw)) return null;
  const out: Unit[] = [];
  for (const item of raw.slice(0, 64)) {
    if (!isRecord(item)) continue;
    const id = cleanStr(item.id, 128);
    const name = cleanStr(item.name, 128);
    if (!id || !name) continue;
    const runtime = VALID_UNIT_RUNTIME.has(item.runtime as Unit["runtime"])
      ? (item.runtime as Unit["runtime"])
      : "docker";
    const state = VALID_UNIT_STATE.has(item.state as Unit["state"]) ? (item.state as Unit["state"]) : "unknown";
    const health = VALID_HEALTH.has(item.health as Health) ? (item.health as Health) : "unknown";
    const bindings = Array.isArray(item.bindings)
      ? item.bindings
          .map((b) => cleanStr(b, 64))
          .filter(Boolean)
          .slice(0, 16)
      : [];
    const actions = Array.isArray(item.actions) ? item.actions.filter(isActionKind).slice(0, 8) : [];
    out.push({
      id,
      name,
      nodeId: cleanStr(item.nodeId, 64) || "vps",
      scope: cleanStr(item.scope, 64) || "vps",
      runtime,
      state,
      health,
      cpuPct: finiteOrNull(item.cpuPct, 0, 10000),
      memBytes: nonNegIntOrNull(item.memBytes),
      uptimeSec: nonNegIntOrNull(item.uptimeSec),
      restarts: nonNegIntOrNull(item.restarts, 1_000_000),
      image: cleanStrOrNull(item.image, 256),
      bindings,
      aux: Boolean(item.aux),
      actions,
    });
  }
  return out;
}

function validateNetwork(raw: unknown): NetworkInfo | null {
  if (!isRecord(raw)) return null;

  let wg: NetworkInfo["wg"] = null;
  if (isRecord(raw.wg)) {
    const iface = cleanStr(raw.wg.iface, 32) || "wg0";
    const peers: WgPeer[] = [];
    if (Array.isArray(raw.wg.peers)) {
      for (const p of raw.wg.peers.slice(0, 32)) {
        if (!isRecord(p)) continue;
        const name = cleanStr(p.name, 64);
        if (!name) continue;
        // Strictly omit publicKey, endpoint, or any unknown fields (Privacy P4).
        peers.push({
          name,
          allowedIps: cleanStr(p.allowedIps, 128),
          latestHandshakeSec: nonNegIntOrNull(p.latestHandshakeSec),
          rxBytes: nonNegInt(p.rxBytes),
          txBytes: nonNegInt(p.txBytes),
        });
      }
    }
    wg = { iface, peers };
  }

  let firewall: NetworkInfo["firewall"] = null;
  if (isRecord(raw.firewall)) {
    const defaultIncoming = VALID_FW_DEFAULT.has(raw.firewall.defaultIncoming as "deny" | "allow" | "reject")
      ? (raw.firewall.defaultIncoming as "deny" | "allow" | "reject")
      : "deny";
    const rules: FirewallRule[] = [];
    if (Array.isArray(raw.firewall.rules)) {
      for (const r of raw.firewall.rules.slice(0, 64)) {
        if (!isRecord(r)) continue;
        const port = cleanStr(r.port, 32);
        if (!port) continue;
        rules.push({
          port,
          proto: VALID_FW_PROTO.has(r.proto as FirewallRule["proto"]) ? (r.proto as FirewallRule["proto"]) : "any",
          action: VALID_FW_ACTION.has(r.action as FirewallRule["action"])
            ? (r.action as FirewallRule["action"])
            : "deny",
          comment: cleanStr(r.comment, 128),
        });
      }
    }
    firewall = {
      active: Boolean(raw.firewall.active),
      defaultIncoming,
      rules,
    };
  }

  const fail2ban: Fail2banJail[] = [];
  if (Array.isArray(raw.fail2ban)) {
    for (const j of raw.fail2ban.slice(0, 32)) {
      if (!isRecord(j)) continue;
      const name = cleanStr(j.name, 64);
      if (!name) continue;
      fail2ban.push({
        name,
        banned: nonNegInt(j.banned, 1_000_000),
        totalBanned: nonNegInt(j.totalBanned, 100_000_000),
      });
    }
  }

  const certs: CertInfo[] = [];
  if (Array.isArray(raw.certs)) {
    for (const c of raw.certs.slice(0, 32)) {
      if (!isRecord(c)) continue;
      const host = cleanStr(c.host, 128);
      const expiresAt = nonNegIntOrNull(c.expiresAt);
      if (!host || expiresAt === null) continue;
      certs.push({ host, expiresAt });
    }
  }

  return { wg, firewall, fail2ban, certs };
}

function validateBackups(raw: unknown): BackupsInfo | null {
  if (!isRecord(raw)) return null;
  const restic: ResticSnapshot[] = [];
  if (Array.isArray(raw.restic)) {
    for (const s of raw.restic.slice(0, 30)) {
      if (!isRecord(s)) continue;
      const id = cleanStr(s.id, 64);
      const time = nonNegIntOrNull(s.time);
      if (!id || time === null) continue;
      restic.push({
        id,
        time,
        sizeBytes: nonNegIntOrNull(s.sizeBytes),
        durationSec: finiteOrNull(s.durationSec, 0, 86400),
      });
    }
  }

  const databases: DbStore[] = [];
  if (Array.isArray(raw.databases)) {
    for (const d of raw.databases.slice(0, 32)) {
      if (!isRecord(d)) continue;
      const name = cleanStr(d.name, 128);
      if (!name) continue;
      databases.push({
        name,
        nodeId: cleanStr(d.nodeId, 64) || "vps",
        engine: VALID_DB_ENGINE.has(d.engine as DbStore["engine"]) ? (d.engine as DbStore["engine"]) : "sqlite",
        sizeBytes: nonNegIntOrNull(d.sizeBytes),
        lastCheckAt: nonNegIntOrNull(d.lastCheckAt),
        checkOk: typeof d.checkOk === "boolean" ? d.checkOk : null,
      });
    }
  }

  const copies: BackupCopy[] = [];
  if (Array.isArray(raw.copies)) {
    for (const c of raw.copies.slice(0, 8)) {
      if (!isRecord(c)) continue;
      const name = cleanStr(c.name, 64);
      if (!name) continue;
      copies.push({
        name,
        lastSuccessAt: nonNegIntOrNull(c.lastSuccessAt),
        maxAgeHours: nonNegIntOrNull(c.maxAgeHours) || 28,
      });
    }
  }

  return { restic, databases, copies };
}

function validateJobs(raw: unknown): Job[] | null {
  if (!Array.isArray(raw)) return null;
  const out: Job[] = [];
  for (const j of raw.slice(0, 64)) {
    if (!isRecord(j)) continue;
    const id = cleanStr(j.id, 64);
    const name = cleanStr(j.name, 128);
    if (!id || !name) continue;
    out.push({
      id,
      name,
      nodeId: cleanStr(j.nodeId, 64) || "vps",
      kind: VALID_JOB_KIND.has(j.kind as Job["kind"]) ? (j.kind as Job["kind"]) : "cron",
      schedule: cleanStr(j.schedule, 128),
      nextRunAt: nonNegIntOrNull(j.nextRunAt),
      lastRunAt: nonNegIntOrNull(j.lastRunAt),
      lastExit: finiteOrNull(j.lastExit, -1000, 1000) !== null ? Math.round(Number(j.lastExit)) : null,
      lastDurationSec: finiteOrNull(j.lastDurationSec, 0, 86400),
      lastOutput: cleanStrOrNull(j.lastOutput, 2048),
      runnable: Boolean(j.runnable),
    });
  }
  return out;
}

function validateUpdates(raw: unknown): PendingUpdate[] | null {
  if (!Array.isArray(raw)) return null;
  const out: PendingUpdate[] = [];
  for (const u of raw.slice(0, 200)) {
    if (!isRecord(u)) continue;
    const name = cleanStr(u.name, 128);
    if (!name) continue;
    out.push({
      name,
      nodeId: cleanStr(u.nodeId, 64) || "vps",
      from: cleanStr(u.from, 64),
      to: cleanStr(u.to, 64),
      kind: VALID_UPDATE_KIND.has(u.kind as PendingUpdate["kind"]) ? (u.kind as PendingUpdate["kind"]) : "package",
    });
  }
  return out;
}

function validateSeedbox(raw: unknown): SeedboxSnapshot | null {
  if (!isRecord(raw)) return null;
  const queue: QueueItem[] = [];
  if (Array.isArray(raw.queue)) {
    for (const q of raw.queue.slice(0, 100)) {
      if (!isRecord(q)) continue;
      const id = cleanStr(q.id, 64);
      const name = cleanStr(q.name, 256);
      if (!id || !name) continue;
      queue.push({
        id,
        name,
        category: cleanStr(q.category, 64) || "default",
        state: VALID_QUEUE_STATE.has(q.state as QueueItem["state"]) ? (q.state as QueueItem["state"]) : "queued",
        progress: finiteOrNull(q.progress, 0, 100) ?? 0,
        sizeBytes: nonNegInt(q.sizeBytes),
        downBps: nonNegInt(q.downBps),
        upBps: nonNegInt(q.upBps),
        ratio: nonNegNum(q.ratio, 100_000),
        etaSec: nonNegIntOrNull(q.etaSec, 365 * 86400),
        seeds: nonNegInt(q.seeds, 1_000_000),
        peers: nonNegInt(q.peers, 1_000_000),
      });
    }
  }

  const services: ServiceHealth[] = [];
  if (Array.isArray(raw.services)) {
    for (const s of raw.services.slice(0, 32)) {
      if (!isRecord(s)) continue;
      const name = cleanStr(s.name, 64);
      if (!name) continue;
      services.push({
        name,
        ok: Boolean(s.ok),
        latencyMs: finiteOrNull(s.latencyMs, 0, 600_000),
        version: cleanStrOrNull(s.version, 64),
      });
    }
  }

  const maintRaw = isRecord(raw.maintenance) ? raw.maintenance : {};
  const maintItems: MaintenanceSummary["items"] = [];
  if (Array.isArray(maintRaw.items)) {
    for (const m of maintRaw.items.slice(0, 20)) {
      if (!isRecord(m)) continue;
      const id = cleanStr(m.id, 64);
      const title = cleanStr(m.title, 256);
      if (!id || !title) continue;
      maintItems.push({
        id,
        title,
        source: cleanStr(m.source, 64),
        message: cleanStr(m.message, 256),
      });
    }
  }

  return {
    downBps: nonNegInt(raw.downBps),
    upBps: nonNegInt(raw.upBps),
    freeBytes: nonNegIntOrNull(raw.freeBytes),
    activeTorrents: nonNegInt(raw.activeTorrents, 100_000),
    queue,
    services,
    maintenance: {
      stalled: nonNegInt(maintRaw.stalled, 100_000),
      arrWarnings: nonNegInt(maintRaw.arrWarnings, 100_000),
      duplicates: nonNegInt(maintRaw.duplicates, 100_000),
      items: maintItems,
    },
  };
}

function validateHostUsers(raw: unknown): HostUser[] | null {
  if (!Array.isArray(raw)) return null;
  const out: HostUser[] = [];
  for (const u of raw.slice(0, 50)) {
    if (!isRecord(u)) continue;
    const name = cleanStr(u.name, 64);
    if (!name) continue;
    const keyFingerprints = Array.isArray(u.keyFingerprints)
      ? u.keyFingerprints
          .map((k) => cleanStr(k, 64))
          .filter(Boolean)
          .slice(0, 16)
      : [];
    out.push({
      name,
      sudo: Boolean(u.sudo),
      keyFingerprints,
    });
  }
  return out;
}

function maskEmailDefense(raw: unknown): string {
  const cleaned = cleanStr(raw, 128);
  if (!cleaned) return "";
  const at = cleaned.indexOf("@");
  if (at <= 0) return cleaned;
  const local = cleaned.slice(0, at);
  const domain = cleaned.slice(at + 1);
  const dot = domain.lastIndexOf(".");
  if (dot <= 0) {
    return `${local[0]}***@${domain[0] ?? "*"}***`;
  }
  return `${local[0]}***@${domain[0]}***${domain.slice(dot)}`;
}

function validateBoothUsers(raw: unknown): BoothUser[] | null {
  if (!Array.isArray(raw)) return null;
  const out: BoothUser[] = [];
  for (const u of raw.slice(0, 50)) {
    if (!isRecord(u)) continue;
    const username = cleanStr(u.username, 64);
    if (!username) continue;
    out.push({
      username,
      role: VALID_BOOTH_ROLE.has(u.role as BoothUser["role"]) ? (u.role as BoothUser["role"]) : "user",
      emailMasked: maskEmailDefense(u.emailMasked),
      passkeys: nonNegInt(u.passkeys, 100),
      active: Boolean(u.active),
    });
  }
  return out;
}

export function validateSection(name: SectionName, raw: unknown): unknown | null {
  switch (name) {
    case "units":
      return validateUnits(raw);
    case "network":
      return validateNetwork(raw);
    case "backups":
      return validateBackups(raw);
    case "jobs":
      return validateJobs(raw);
    case "updates":
      return validateUpdates(raw);
    case "seedbox":
      return validateSeedbox(raw);
    case "host_users":
      return validateHostUsers(raw);
    case "booth_users":
      return validateBoothUsers(raw);
    default:
      return null;
  }
}
