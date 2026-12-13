export interface DashboardLink {
  label: string;
  url: string;
}

export interface BackupLabels {
  primary: string;
  app: string;
  sync: string;
}

export interface DashboardConfig {
  dashboardName: string;
  primaryNodeId: string;
  auxContainersLabel: string;
  backupLabels: BackupLabels;
  links: DashboardLink[];
}

export interface ContainerState {
  name: string;
  status: string;
  healthy: boolean;
}

export interface PortState {
  port: number;
  label: string;
  open: boolean;
}

export interface NodeStatus {
  nodeId: string;
  hostname: string | null;
  status: string;
  stale: boolean;
  ageMinutes: number;
  diskPct: number | null;
  memAvailMb: number | null;
  memTotalMb: number | null;
  swapUsedPct: number | null;
  swapUsedMb: number | null;
  backupPrimaryAgeH: number | null;
  backupAppAgeH: number | null;
  backupSyncAgeH: number | null;
  containers: ContainerState[];
  auxRunning: number | null;
  auxTotal: number | null;
  ports: PortState[];
  summary: string | null;
  createdAt: number;
}

export interface ProbeLatest {
  ok: boolean;
  statusCode: number;
  latencyMs: number;
  detail: Record<string, unknown> | null;
  error: string | null;
  checkedAt: number;
}

export interface ProbeSeriesPoint {
  t: number;
  ms: number;
  ok: boolean;
}

export interface ProbeSummary {
  id: string;
  label: string;
  url: string;
  latest: ProbeLatest | null;
  uptime24h: number | null;
  uptime7d: number | null;
  avgMs24h: number | null;
  recentSeries: ProbeSeriesPoint[];
}

export interface HealthcheckItem {
  name: string;
  slug: string;
  status: string;
  lastPing: string | null;
  nextPing: string | null;
  nPings: number;
  graceSec: number;
}

export interface CfDayPoint {
  date: string;
  requests: number;
  cachedRequests: number;
  bytes: number;
  threats: number;
  pageViews: number;
}

export interface IncidentRow {
  id: number;
  source: string;
  severity: string;
  status: string;
  title: string;
  detail: string | null;
  opened_at: number;
  resolved_at: number | null;
}

export interface OverviewResponse {
  generatedAt: number;
  overallStatus: string;
  userEmail?: string;
  config: DashboardConfig;
  vps: NodeStatus | null;
  nodes: NodeStatus[];
  probes: ProbeSummary[];
  healthchecks: {
    updatedAt: number | null;
    checks: HealthcheckItem[];
  };
  cfAnalytics: {
    updatedAt: number | null;
    days: CfDayPoint[];
  };
  incidents: IncidentRow[];
}

export interface VpsHistoryPoint {
  t: number;
  diskPct: number | null;
  memAvailMb: number | null;
  memTotalMb: number | null;
  swapUsedPct: number | null;
}

export interface HistoryProbePoint {
  t: number;
  target: string;
  ok: boolean;
  okRatio?: number;
  ms: number;
}

export interface HistoryResponse {
  range: "24h" | "7d";
  since: number;
  vpsSeries: VpsHistoryPoint[];
  probeSeries: HistoryProbePoint[];
}

export interface IncidentsResponse {
  incidents: IncidentRow[];
}

export interface DbTableSummary {
  name: string;
  count: number;
}

export interface DbTablesResponse {
  tables: DbTableSummary[];
  selectedTable: string | null;
  rows: Array<Record<string, unknown>>;
}
