import type {
  ActionIntent,
  ActionStatus,
  BackupsInfo,
  HomeDeviceHistory,
  HomeDevicesView,
  Job,
  LogLine,
  LogVolume,
  NetworkInfo,
  NodeDetail,
  PendingUpdate,
  Section,
  SeedboxSnapshot,
  SettingsView,
  Summary,
  Unit,
} from "@contract";
import type { DbTablesResponse, HistoryResponse, IncidentsResponse } from "@/app/v1-types";

export const FIXTURE_NOW = Math.floor(Date.now() / 1000);

export function unavailableSection<T>(reason: "no_agent" | "stale" | "disabled" = "no_agent"): Section<T> {
  return {
    available: false,
    updatedAt: null,
    data: null,
    reason,
  };
}

export const FIXTURE_SUMMARY: Summary = {
  generatedAt: FIXTURE_NOW,
  viewer: { email: "ops@example.com" },
  status: { up: 3, total: 4 },
  headline: "1 node degraded — seedbox RTT elevated.",
  nodes: [
    {
      id: "vps-01",
      label: "vps-01",
      kind: "vps",
      scopes: ["vps", "media"],
      health: "ok",
      latencyMs: 24,
      detail: "Heartbeat ok",
      lastSeenAt: FIXTURE_NOW - 45,
    },
    {
      id: "seedbox-01",
      label: "seedbox-01",
      kind: "seedbox",
      scopes: ["seedbox", "media"],
      health: "warn",
      latencyMs: 142,
      detail: "HTTP 200 · elevated RTT",
      lastSeenAt: FIXTURE_NOW - 60,
    },
    {
      id: "site",
      label: "site.example.com",
      kind: "site",
      scopes: ["site"],
      health: "ok",
      latencyMs: 18,
      detail: "HTTP 200",
      lastSeenAt: FIXTURE_NOW - 30,
    },
    {
      id: "edge-probe",
      label: "edge-probe",
      kind: "probe",
      scopes: ["vps"],
      health: "fail",
      latencyMs: null,
      detail: "Heartbeat stale",
      lastSeenAt: FIXTURE_NOW - 3600,
    },
  ],
  scopes: [
    { id: "site", label: "Site" },
    { id: "media", label: "Media" },
    { id: "seedbox", label: "Seedbox" },
    { id: "vps", label: "VPS" },
  ],
  traffic: {
    available: true,
    updatedAt: FIXTURE_NOW - 120,
    data: {
      requestsPerHour: 14_200,
      p95Ms: 42,
      errors5xx: 2,
    },
  },
  logs: {
    available: true,
    updatedAt: FIXTURE_NOW - 15,
    data: {
      linesPerMin: 34,
      warn1h: 5,
    },
  },
  backups: {
    available: true,
    updatedAt: FIXTURE_NOW - 300,
    data: {
      lastSnapshotAt: FIXTURE_NOW - 7200,
      vpsDiskUsedPct: 61,
      seedboxFreeBytes: 640 * 1024 ** 3,
    },
  },
  incidentsOpen: 1,
  links: {
    boothUrl: "https://media.example.com",
  },
};

export const FIXTURE_NODE_DETAIL: NodeDetail = {
  ...FIXTURE_SUMMARY.nodes[0],
  meters: [
    { key: "cpu", label: "CPU", value: 32, max: 100, unit: "%" },
    { key: "mem", label: "RAM", value: 58, max: 100, unit: "%" },
    { key: "disk", label: "Disk", value: 61, max: 100, unit: "%" },
    { key: "tls_days", label: "TLS expiry", value: 54, max: 90, unit: "d" },
  ],
  facts: [
    { label: "Node ID", value: "vps-01" },
    { label: "Kind", value: "vps" },
  ],
  actions: [
    { kind: "job.run", target: "health-check-all", label: "Run health check" },
    { kind: "backup.snapshot", target: "restic-vps", label: "Trigger snapshot" },
  ],
};

export const FIXTURE_HISTORY: HistoryResponse = {
  range: "24h",
  since: FIXTURE_NOW - 86_400,
  vpsSeries: [
    { t: FIXTURE_NOW - 7200, diskPct: 60, memAvailMb: 3400, memTotalMb: 8192, swapUsedPct: 4 },
    { t: FIXTURE_NOW - 3600, diskPct: 61, memAvailMb: 3350, memTotalMb: 8192, swapUsedPct: 4 },
    { t: FIXTURE_NOW, diskPct: 61, memAvailMb: 3420, memTotalMb: 8192, swapUsedPct: 3 },
  ],
  probeSeries: [
    { t: FIXTURE_NOW - 7200, target: "site", ok: true, ms: 21 },
    { t: FIXTURE_NOW - 5400, target: "site", ok: true, ms: 29 },
    { t: FIXTURE_NOW - 3600, target: "site", ok: true, ms: 18 },
    { t: FIXTURE_NOW - 1800, target: "site", ok: true, ms: 44 },
    { t: FIXTURE_NOW, target: "site", ok: true, ms: 26 },
  ],
};

export const FIXTURE_UNITS: Unit[] = [
  {
    id: "docker:booth-app",
    name: "booth-app",
    nodeId: "vps-01",
    scope: "media",
    runtime: "docker",
    state: "running",
    health: "ok",
    cpuPct: 4.5,
    memBytes: 312 * 1024 ** 2,
    uptimeSec: 432_000,
    restarts: 0,
    image: "ghcr.io/example/booth:latest",
    bindings: ["127.0.0.1:8888"],
    aux: false,
    actions: ["container.restart"],
  },
  {
    id: "docker:caddy-edge",
    name: "caddy-edge",
    nodeId: "vps-01",
    scope: "site",
    runtime: "docker",
    state: "running",
    health: "warn",
    cpuPct: 12.1,
    memBytes: 128 * 1024 ** 2,
    uptimeSec: 18_400,
    restarts: 2,
    image: "caddy:2.9-alpine",
    bindings: ["127.0.0.1:8080"],
    aux: false,
    actions: ["container.restart"],
  },
  {
    id: "docker:aux-transcoder",
    name: "aux-transcoder",
    nodeId: "vps-01",
    scope: "media",
    runtime: "docker",
    state: "exited",
    health: "warn",
    cpuPct: 0,
    memBytes: 0,
    uptimeSec: 0,
    restarts: 0,
    image: "ghcr.io/example/transcoder:1.2",
    bindings: [],
    aux: true,
    actions: ["container.restart"],
  },
  {
    id: "systemd:ops-agent",
    name: "ops-agent.service",
    nodeId: "seedbox-01",
    scope: "seedbox",
    runtime: "systemd",
    state: "running",
    health: "ok",
    cpuPct: 0.4,
    memBytes: 42 * 1024 ** 2,
    uptimeSec: 864_000,
    restarts: 0,
    image: null,
    bindings: [],
    aux: false,
    actions: [],
  },
];

export const FIXTURE_NETWORK: NetworkInfo = {
  wg: {
    iface: "wg0",
    peers: [
      {
        name: "vps-01",
        allowedIps: "192.0.2.1/32",
        latestHandshakeSec: 42,
        rxBytes: 1_500_000_000,
        txBytes: 900_000_000,
      },
      {
        name: "seedbox-01",
        allowedIps: "192.0.2.2/32",
        latestHandshakeSec: 200,
        rxBytes: 420_000_000,
        txBytes: 210_000_000,
      },
      {
        name: "edge-probe",
        allowedIps: "198.51.100.4/32",
        latestHandshakeSec: 15_000,
        rxBytes: 12_000_000,
        txBytes: 8_000_000,
      },
    ],
  },
  firewall: {
    active: true,
    defaultIncoming: "deny",
    rules: [
      { port: "443", proto: "tcp", action: "allow", comment: "HTTPS edge" },
      { port: "51820", proto: "udp", action: "limit", comment: "WireGuard mesh" },
      { port: "25", proto: "tcp", action: "deny", comment: "Block SMTP" },
    ],
  },
  fail2ban: [
    { name: "sshd", banned: 3, totalBanned: 47 },
    { name: "caddy-auth", banned: 1, totalBanned: 12 },
  ],
  certs: [
    { host: "site.example.com", expiresAt: FIXTURE_NOW + 60 * 86_400 },
    { host: "media.example.com", expiresAt: FIXTURE_NOW + 10 * 86_400 },
  ],
};

export const FIXTURE_SEEDBOX: SeedboxSnapshot = {
  downBps: 18_500_000,
  upBps: 4_200_000,
  freeBytes: 640 * 1024 ** 3,
  activeTorrents: 3,
  queue: [
    {
      id: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      name: "Sample.Film.2025.1080p.WEB-DL",
      category: "movies",
      state: "downloading",
      progress: 0.64,
      sizeBytes: 4_800_000_000,
      downBps: 12_500_000,
      upBps: 500_000,
      ratio: 0.12,
      etaSec: 240,
      seeds: 18,
      peers: 4,
    },
    {
      id: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      name: "Documentary.S01.2160p.REMUX",
      category: "tv",
      state: "seeding",
      progress: 1,
      sizeBytes: 18_200_000_000,
      downBps: 0,
      upBps: 3_700_000,
      ratio: 2.45,
      etaSec: null,
      seeds: 9,
      peers: 2,
    },
    {
      id: "cccccccccccccccccccccccccccccccccccccccc",
      name: "Archive.Concert.2024.1080p",
      category: "movies",
      state: "completed",
      progress: 1,
      sizeBytes: 2_100_000_000,
      downBps: 0,
      upBps: 0,
      ratio: 1.05,
      etaSec: null,
      seeds: 5,
      peers: 0,
    },
    {
      id: "dddddddddddddddddddddddddddddddddddddddd",
      name: "Linux.ISO.Distribution.2026",
      category: "other",
      state: "paused",
      progress: 0.25,
      sizeBytes: 1_200_000_000,
      downBps: 0,
      upBps: 0,
      ratio: 0,
      etaSec: null,
      seeds: 30,
      peers: 1,
    },
  ],
  services: [
    { name: "Radarr", ok: true, latencyMs: 32, version: "5.14.0" },
    { name: "Sonarr", ok: true, latencyMs: 28, version: "4.0.10" },
    { name: "Prowlarr", ok: false, latencyMs: null, version: "1.24.0" },
  ],
  maintenance: {
    stalled: 1,
    arrWarnings: 1,
    duplicates: 0,
    items: [
      {
        id: "radarr:42",
        title: "Stalled.Release.2025.720p",
        source: "radarr",
        message: "No seeders seen in 24h",
      },
    ],
  },
};

export const FIXTURE_LOGS: LogLine[] = [
  {
    id: 101,
    ts: FIXTURE_NOW - 120,
    nodeId: "vps-01",
    scope: "vps",
    unit: "ops-agent.service",
    level: "info",
    msg: "Pushed v2 snapshot (units, network, backups)",
  },
  {
    id: 102,
    ts: FIXTURE_NOW - 60,
    nodeId: "vps-01",
    scope: "site",
    unit: "caddy-edge",
    level: "warn",
    msg: "Upstream retry on 127.0.0.1:8888",
  },
  {
    id: 103,
    ts: FIXTURE_NOW - 10,
    nodeId: "seedbox-01",
    scope: "seedbox",
    unit: "seedbox-sync",
    level: "error",
    msg: "Tunnel probe timed out after 5000ms",
  },
];

export const FIXTURE_BACKUPS: BackupsInfo = {
  restic: [
    { id: "a1b2c3d4", time: FIXTURE_NOW - 86_400, sizeBytes: 4_100_000_000, durationSec: 94 },
    { id: "e5f6a7b8", time: FIXTURE_NOW - 3_600, sizeBytes: 4_250_000_000, durationSec: 88 },
  ],
  databases: [
    {
      name: "booth.db",
      nodeId: "vps-01",
      engine: "sqlite",
      sizeBytes: 64 * 1024 ** 2,
      lastCheckAt: FIXTURE_NOW - 1800,
      checkOk: true,
    },
    {
      name: "index.db",
      nodeId: "vps-01",
      engine: "sqlite",
      sizeBytes: 18 * 1024 ** 2,
      lastCheckAt: FIXTURE_NOW - 1800,
      checkOk: false,
    },
    {
      name: "D1",
      nodeId: "edge",
      engine: "d1",
      sizeBytes: null,
      lastCheckAt: FIXTURE_NOW,
      checkOk: true,
    },
  ],
};

export const FIXTURE_DB_TABLES: DbTablesResponse = {
  tables: [
    { name: "node_heartbeats", count: 412 },
    { name: "incidents", count: 14 },
    { name: "ops_snapshots", count: 8 },
  ],
  selectedTable: "incidents",
  rows: [
    { id: 1, source: "vps-01", status: "open", title: "Disk threshold warning" },
    { id: 2, source: "site", status: "resolved", title: "Edge latency spike" },
  ],
};

export const FIXTURE_JOBS: Job[] = [
  {
    id: "restic-backup",
    name: "Restic nightly backup",
    nodeId: "vps-01",
    kind: "systemd-timer",
    schedule: "30 2 * * *",
    nextRunAt: FIXTURE_NOW + 14_400,
    lastRunAt: FIXTURE_NOW - 72_000,
    lastExit: 0,
    lastDurationSec: 88,
    lastOutput: "snapshot e5f6a7b8 saved",
    runnable: true,
  },
  {
    id: "db-integrity",
    name: "SQLite integrity check",
    nodeId: "vps-01",
    kind: "cron",
    schedule: "0 4 * * *",
    nextRunAt: FIXTURE_NOW + 21_600,
    lastRunAt: FIXTURE_NOW - 64_800,
    lastExit: 2,
    lastDurationSec: 12,
    lastOutput: "index.db pragma integrity_check failed",
    runnable: true,
  },
  {
    id: "hc:vps-watchdog",
    name: "VPS watchdog ping",
    nodeId: "edge",
    kind: "healthcheck",
    schedule: "grace 15m",
    nextRunAt: FIXTURE_NOW + 900,
    lastRunAt: FIXTURE_NOW - 300,
    lastExit: 0,
    lastDurationSec: null,
    lastOutput: null,
    runnable: false,
  },
];

export const FIXTURE_INCIDENTS: IncidentsResponse = {
  incidents: [
    {
      id: 1,
      source: "vps-01",
      severity: "warn",
      status: "open",
      title: "Seedbox tunnel RTT elevated",
      detail: "RTT above 120ms for 15 minutes",
      opened_at: FIXTURE_NOW - 1800,
      resolved_at: null,
    },
    {
      id: 2,
      source: "site",
      severity: "warn",
      status: "resolved",
      title: "Edge 5xx burst",
      detail: "Recovered automatically",
      opened_at: FIXTURE_NOW - 86_400,
      resolved_at: FIXTURE_NOW - 86_400 + 250, // 4m 10s
    },
    {
      id: 3,
      source: "vps-01",
      severity: "critical",
      status: "resolved",
      title: "Container restart loop",
      detail: "Resolved after restart",
      opened_at: FIXTURE_NOW - 172_800,
      resolved_at: FIXTURE_NOW - 172_800 + 105, // 1m 45s
    },
  ],
};

export const FIXTURE_UPDATES: PendingUpdate[] = [
  { name: "openssl", nodeId: "vps-01", from: "3.0.13", to: "3.0.15", kind: "security" },
  { name: "caddy", nodeId: "vps-01", from: "2.8.4", to: "2.9.1", kind: "container" },
  { name: "python3", nodeId: "vps-01", from: "3.13.1", to: "3.13.2", kind: "runtime" },
  { name: "curl", nodeId: "seedbox-01", from: "8.5.0", to: "8.7.1", kind: "package" },
];

export const FIXTURE_SETTINGS: SettingsView = {
  viewer: { email: "ops@example.com" },
  hostUsers: {
    available: true,
    updatedAt: FIXTURE_NOW - 600,
    data: [
      { name: "opsadmin", sudo: true, keyFingerprints: ["SHA2:abcd...ef12"] },
      { name: "backup", sudo: false, keyFingerprints: ["SHA2:9988...7766"] },
    ],
  },
  boothUsers: {
    available: true,
    updatedAt: FIXTURE_NOW - 600,
    data: [
      { username: "alex", role: "admin", emailMasked: "a***@e***.com", passkeys: 2, active: true },
      { username: "guest", role: "user", emailMasked: "g***@e***.net", passkeys: 0, active: false },
    ],
  },
  alerting: {
    healthchecks: true,
    webhookConfigured: true,
  },
  policy: {
    tlsWarnDays: 30,
    nodeStaleMin: 35,
  },
  links: {
    boothUrl: "https://media.example.com",
  },
};

export function makeActionIntent(overrides: Partial<ActionIntent> = {}): ActionIntent {
  return {
    intentId: "intent-001",
    kind: "job.run",
    target: "health-check-all",
    summary: "Run job health-check-all",
    destructive: false,
    expiresAt: FIXTURE_NOW + 120,
    ...overrides,
  };
}

export function makeActionStatus(overrides: Partial<ActionStatus> = {}): ActionStatus {
  return {
    id: "action-001",
    kind: "job.run",
    target: "health-check-all",
    status: "succeeded",
    requestedBy: "ops@example.com",
    createdAt: FIXTURE_NOW,
    finishedAt: FIXTURE_NOW + 3,
    exitCode: 0,
    output: "All checks passed",
    ...overrides,
  };
}

/** 6h of 5-minute buckets ending at the bucket after FIXTURE_NOW; the last two buckets carry lines. */
export function makeLogVolume(range: LogVolume["range"] = "6h"): LogVolume {
  const bucketSec = range === "1h" ? 60 : range === "6h" ? 300 : 900;
  const count = (range === "1h" ? 3600 : range === "6h" ? 21_600 : 86_400) / bucketSec;
  const to = (Math.floor(FIXTURE_NOW / bucketSec) + 1) * bucketSec;
  const from = to - count * bucketSec;
  const buckets = Array.from({ length: count }, (_, i) => ({
    t: from + i * bucketSec,
    error: 0,
    warn: 0,
    info: 0,
    debug: 0,
  }));
  buckets[count - 2] = { ...buckets[count - 2], error: 2, warn: 3, info: 10 };
  buckets[count - 1] = { ...buckets[count - 1], warn: 1, info: 4, debug: 1 };
  return { range, bucketSec, from, to, buckets };
}

export const FIXTURE_DEVICES: HomeDevicesView = {
  devices: [
    {
      id: "a1b2c3d4e5f6",
      name: "Living room TV",
      kind: "tv",
      vendor: "Samsung",
      online: true,
      lastSeenAt: FIXTURE_NOW,
      via: "arp",
      named: true,
      firstSeenAt: null,
      isNew: false,
      usuallyOnline: false,
      presence24h: Array.from({ length: 24 }, (_, i) => i > 4),
    },
    {
      id: "4b02aa99cc11",
      name: "Unknown device 4b02",
      kind: "unknown",
      vendor: "Espressif",
      online: true,
      lastSeenAt: FIXTURE_NOW,
      via: "arp",
      named: false,
      firstSeenAt: FIXTURE_NOW - 240,
      isNew: true,
      usuallyOnline: false,
      presence24h: Array.from({ length: 24 }, (_, i) => i === 23),
    },
    {
      id: "0011223344556677",
      name: "Washer",
      kind: "appliance",
      vendor: null,
      online: false,
      lastSeenAt: FIXTURE_NOW - 7200,
      via: "arp",
      named: true,
      firstSeenAt: null,
      isNew: false,
      usuallyOnline: true,
      presence24h: Array.from({ length: 24 }, (_, i) => i < 22),
    },
  ],
};

export const FIXTURE_DEVICE_HISTORY: HomeDeviceHistory = {
  id: "a1b2c3d4e5f6",
  firstSeenAt: null,
  fromHour: (Math.floor(FIXTURE_NOW / 3600) - 167) * 3600,
  hours: Array.from({ length: 168 }, (_, i) => i % 3 !== 0),
};
