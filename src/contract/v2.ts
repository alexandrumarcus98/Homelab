export type Health = "ok" | "warn" | "fail" | "unknown";

export interface Scope {
  id: string;
  label: string;
}

export interface Section<T> {
  available: boolean;
  updatedAt: number | null;
  data: T | null;
  reason?: "no_agent" | "stale" | "disabled";
}

export interface NodeSummary {
  id: string;
  label: string;
  kind: "vps" | "seedbox" | "site" | "probe";
  scopes: string[];
  health: Health;
  latencyMs: number | null;
  detail: string;
  lastSeenAt: number | null;
}

export interface NodeDetail extends NodeSummary {
  meters: {
    key: "cpu" | "mem" | "disk" | "cache" | "tls_days";
    label: string;
    value: number;
    max: number;
    unit: string;
  }[];
  facts: {
    label: string;
    value: string;
  }[];
  actions: {
    kind: ActionKind;
    target: string;
    label: string;
  }[];
}

export interface Summary {
  generatedAt: number;
  viewer: { email: string };
  status: { up: number; total: number };
  headline: string;
  nodes: NodeSummary[];
  scopes: Scope[];
  traffic: Section<{
    requestsPerHour: number;
    p95Ms: number | null;
    errors5xx: number;
  }>;
  logs: Section<{
    linesPerMin: number;
    warn1h: number;
  }>;
  backups: Section<{
    lastSnapshotAt: number | null;
    vpsDiskUsedPct: number | null;
    seedboxFreeBytes: number | null;
  }>;
  incidentsOpen: number;
  links: { boothUrl: string | null };
}

export interface Unit {
  id: string;
  name: string;
  nodeId: string;
  scope: string;
  runtime: "docker" | "systemd";
  state: "running" | "exited" | "restarting" | "paused" | "unknown";
  health: Health;
  cpuPct: number | null;
  memBytes: number | null;
  uptimeSec: number | null;
  restarts: number | null;
  image: string | null;
  bindings: string[];
  aux: boolean;
  actions: ActionKind[];
}

export interface WgPeer {
  name: string;
  allowedIps: string;
  latestHandshakeSec: number | null;
  rxBytes: number;
  txBytes: number;
}

export interface FirewallRule {
  port: string;
  proto: "tcp" | "udp" | "any";
  action: "allow" | "limit" | "deny";
  comment: string;
}

export interface Fail2banJail {
  name: string;
  banned: number;
  totalBanned: number;
}

export interface CertInfo {
  host: string;
  expiresAt: number;
}

export interface NetworkInfo {
  wg: { iface: string; peers: WgPeer[] } | null;
  firewall: {
    active: boolean;
    defaultIncoming: "deny" | "allow" | "reject";
    rules: FirewallRule[];
  } | null;
  fail2ban: Fail2banJail[];
  certs: CertInfo[];
}

export interface QueueItem {
  id: string;
  name: string;
  category: string;
  state: "downloading" | "seeding" | "completed" | "paused" | "stalled" | "queued" | "error";
  progress: number;
  sizeBytes: number;
  downBps: number;
  upBps: number;
  ratio: number;
  etaSec: number | null;
  seeds: number;
  peers: number;
}

export interface ServiceHealth {
  name: string;
  ok: boolean;
  latencyMs: number | null;
  version: string | null;
}

export interface MaintenanceSummary {
  stalled: number;
  arrWarnings: number;
  duplicates: number;
  items: {
    id: string;
    title: string;
    source: string;
    message: string;
  }[];
}

export interface SeedboxSnapshot {
  downBps: number;
  upBps: number;
  freeBytes: number | null;
  activeTorrents: number;
  queue: QueueItem[];
  services: ServiceHealth[];
  maintenance: MaintenanceSummary;
}

export interface ResticSnapshot {
  id: string;
  time: number;
  sizeBytes: number | null;
  durationSec: number | null;
}

export interface DbStore {
  name: string;
  nodeId: string;
  engine: "sqlite" | "d1";
  sizeBytes: number | null;
  lastCheckAt: number | null;
  checkOk: boolean | null;
}

/** A second copy of the backups in another place. */
export interface BackupCopy {
  name: string;
  /** Unix seconds of the last finished copy; null if it never finished. */
  lastSuccessAt: number | null;
  maxAgeHours: number;
}

export interface BackupsInfo {
  restic: ResticSnapshot[];
  databases: DbStore[];
  /** Missing in snapshots stored by an older agent. */
  copies?: BackupCopy[];
}

export interface Job {
  id: string;
  name: string;
  nodeId: string;
  kind: "cron" | "systemd-timer" | "healthcheck";
  schedule: string;
  nextRunAt: number | null;
  lastRunAt: number | null;
  lastExit: number | null;
  lastDurationSec: number | null;
  lastOutput: string | null;
  runnable: boolean;
}

export interface PendingUpdate {
  name: string;
  nodeId: string;
  from: string;
  to: string;
  kind: "security" | "package" | "container" | "runtime";
}

export interface LogLine {
  id: number;
  ts: number;
  nodeId: string;
  scope: string;
  unit: string;
  level: "debug" | "info" | "warn" | "error";
  msg: string;
}

export type LogVolumeRange = "1h" | "6h" | "24h";

/** Bucket width per range: 1h → 60 s, 6h → 300 s, 24h → 900 s. */
export const LOG_VOLUME_BUCKET_SEC: Record<LogVolumeRange, number> = { "1h": 60, "6h": 300, "24h": 900 };

export interface LogVolumeBucket {
  /** Bucket start, unix seconds; the bucket covers [t, t + bucketSec). */
  t: number;
  error: number;
  warn: number;
  info: number;
  debug: number;
}

export interface LogVolume {
  range: LogVolumeRange;
  bucketSec: number;
  from: number;
  to: number;
  buckets: LogVolumeBucket[];
}

export interface HostUser {
  name: string;
  sudo: boolean;
  keyFingerprints: string[];
}

export interface BoothUser {
  username: string;
  role: "admin" | "user";
  emailMasked: string;
  passkeys: number;
  active: boolean;
}

export interface SettingsView {
  viewer: { email: string };
  hostUsers: Section<HostUser[]>;
  boothUsers: Section<BoothUser[]>;
  alerting: { healthchecks: boolean; webhookConfigured: boolean };
  policy: { tlsWarnDays: number; nodeStaleMin: number };
  links: { boothUrl: string | null };
}

export type ActionKind =
  | "container.restart"
  | "job.run"
  | "backup.snapshot"
  | "seedbox.pause"
  | "seedbox.resume"
  | "seedbox.blacklist_research";

export interface ActionIntent {
  intentId: string;
  kind: ActionKind;
  target: string;
  summary: string;
  destructive: boolean;
  expiresAt: number;
}

export interface ActionStatus {
  id: string;
  kind: ActionKind;
  target: string;
  status: "queued" | "claimed" | "succeeded" | "failed" | "expired";
  requestedBy: string;
  createdAt: number;
  finishedAt: number | null;
  exitCode: number | null;
  output: string | null;
}

export interface AgentSnapshotV2 {
  schema_version: 2;
  node_id: string;
  collected_at: number;
  sections: Partial<{
    units: Unit[];
    network: NetworkInfo;
    backups: BackupsInfo;
    jobs: Job[];
    updates: PendingUpdate[];
    seedbox: SeedboxSnapshot;
    host_users: HostUser[];
    booth_users: BoothUser[];
  }>;
}

export interface AgentCommand {
  id: string;
  kind: ActionKind;
  target: string;
  params: Record<string, string>;
}

export interface AgentCommandResult {
  ok: boolean;
  exit_code: number | null;
  output: string;
}

export interface ActionRule {
  destructive: boolean;
  targetPattern: RegExp;
  summary: (target: string) => string;
}

const SLUG_TARGET_RE = /^[a-z0-9][a-z0-9_.-]{0,63}$/;
const INFOHASH_RE = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/;

export const ACTION_RULES: Record<ActionKind, ActionRule> = {
  "container.restart": {
    destructive: true,
    targetPattern: SLUG_TARGET_RE,
    summary: (target) => `Restart container ${target}`,
  },
  "job.run": {
    destructive: false,
    targetPattern: SLUG_TARGET_RE,
    summary: (target) => `Run job ${target}`,
  },
  "backup.snapshot": {
    destructive: false,
    targetPattern: /^restic-vps$/,
    summary: (target) => `Trigger backup snapshot ${target}`,
  },
  "seedbox.pause": {
    destructive: false,
    targetPattern: INFOHASH_RE,
    summary: (target) => `Pause torrent ${target}`,
  },
  "seedbox.resume": {
    destructive: false,
    targetPattern: INFOHASH_RE,
    summary: (target) => `Resume torrent ${target}`,
  },
  "seedbox.blacklist_research": {
    destructive: true,
    targetPattern: /^(radarr|sonarr):[0-9]{1,10}$/,
    summary: (target) => `Blacklist and re-search ${target}`,
  },
};

export type HomeDeviceKind = "phone" | "tv" | "computer" | "appliance" | "network" | "iot" | "unknown";

/** One device on the home network, as reported by the home agent. No MAC or IP address ever leaves the home. */
export interface HomeDevice {
  /** Opaque, stable id derived on the home machine (keyed hash); not reversible to a MAC address. */
  id: string;
  name: string;
  kind: HomeDeviceKind;
  vendor: string | null;
  online: boolean;
  lastSeenAt: number | null;
  /** How the agent noticed it. */
  via: "arp" | "mdns" | "bluetooth";
  /** True when the name comes from the agent's config; false for devices it has never been told about. */
  named: boolean;
}

export interface HomeDevicesSnapshot {
  devices: HomeDevice[];
}

/** A device as the dashboard shows it: the agent's report plus history kept by the Worker. */
export interface HomeDeviceView extends HomeDevice {
  /** When the Worker first saw it; null when it was already there when tracking began. */
  firstSeenAt: number | null;
  /** First seen in the last 24 hours. */
  isNew: boolean;
  /** Offline now, but online in at least 80% of tracked hours over the last 7 days. */
  usuallyOnline: boolean;
  /** The last 24 hours, oldest first; true when the device was seen online in that hour. */
  presence24h: boolean[];
}

export interface HomeDevicesView {
  devices: HomeDeviceView[];
}

/** Hourly presence for one device over the last 7 days. */
export interface HomeDeviceHistory {
  id: string;
  firstSeenAt: number | null;
  /** Epoch seconds at the start of the first hour in `hours`. */
  fromHour: number;
  /** 168 entries, oldest first; true when the device was seen online in that hour. */
  hours: boolean[];
}
