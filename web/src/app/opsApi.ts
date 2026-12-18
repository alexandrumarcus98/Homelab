import type {
  ActionIntent,
  ActionKind,
  ActionStatus,
  BackupsInfo,
  HomeDeviceHistory,
  HomeDevicesView,
  Job,
  LogLine,
  LogVolume,
  LogVolumeRange,
  NetworkInfo,
  NodeDetail,
  PendingUpdate,
  Section,
  SeedboxSnapshot,
  SettingsView,
  Summary,
  Unit,
} from "@contract";
import { createApi } from "@reduxjs/toolkit/query/react";
import { useEffect, useState } from "react";
import { httpBaseQuery } from "./http";
import type { DbTablesResponse, HistoryResponse, IncidentsResponse, OverviewResponse } from "./v1-types";

export const POLL_MS = {
  summary: 30_000,
  node: 30_000,
  containers: 30_000,
  network: 60_000,
  seedbox: 15_000,
  backups: 300_000,
  jobs: 60_000,
  devices: 60_000,
  updates: 300_000,
  action: 2_000,
  logVolume: 60_000,
} as const;

export function usePageVisible(): boolean {
  const [visible, setVisible] = useState<boolean>(() => (typeof document === "undefined" ? true : !document.hidden));

  useEffect(() => {
    const onChange = () => setVisible(!document.hidden);
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  }, []);

  return visible;
}

export function usePollInterval(ms: number): number {
  const visible = usePageVisible();
  return visible ? ms : 0;
}

export interface CreateIntentBody {
  kind: ActionKind;
  target: string;
  params?: Record<string, string>;
}

export interface LogsQueryArgs {
  after?: number;
  level?: string;
  scope?: string;
  q?: string;
  limit?: number;
  since?: number;
  until?: number;
}

export interface LogVolumeArgs {
  range: LogVolumeRange;
  scope?: string;
}

export interface LogsResponse {
  lines: LogLine[];
  cursor: number;
}

export const opsApi = createApi({
  reducerPath: "opsApi",
  baseQuery: httpBaseQuery,
  refetchOnFocus: true,
  tagTypes: [
    "Summary",
    "Node",
    "Containers",
    "Network",
    "Seedbox",
    "Backups",
    "Jobs",
    "Devices",
    "Updates",
    "Incidents",
    "Actions",
  ],
  endpoints: (builder) => ({
    getSummary: builder.query<Summary, void>({
      query: () => "/api/v2/summary",
      providesTags: ["Summary"],
    }),
    getNode: builder.query<NodeDetail, string>({
      query: (id) => `/api/v2/nodes/${encodeURIComponent(id)}`,
      providesTags: (_res, _err, id) => [{ type: "Node", id }],
    }),
    getContainers: builder.query<Section<Unit[]>, void>({
      query: () => "/api/v2/containers",
      providesTags: ["Containers"],
    }),
    getNetwork: builder.query<Section<NetworkInfo>, void>({
      query: () => "/api/v2/network",
      providesTags: ["Network"],
    }),
    getSeedbox: builder.query<Section<SeedboxSnapshot>, void>({
      query: () => "/api/v2/seedbox",
      providesTags: ["Seedbox"],
    }),
    getBackups: builder.query<Section<BackupsInfo>, void>({
      query: () => "/api/v2/backups",
      providesTags: ["Backups"],
    }),
    getJobs: builder.query<Section<Job[]>, void>({
      query: () => "/api/v2/jobs",
      providesTags: ["Jobs"],
    }),
    getDevices: builder.query<Section<HomeDevicesView>, void>({
      query: () => "/api/v2/devices",
      providesTags: ["Devices"],
    }),
    getDeviceHistory: builder.query<HomeDeviceHistory, string>({
      query: (id) => `/api/v2/devices/${encodeURIComponent(id)}/history`,
      providesTags: ["Devices"],
    }),
    getUpdates: builder.query<Section<PendingUpdate[]>, void>({
      query: () => "/api/v2/updates",
      providesTags: ["Updates"],
    }),
    getSettings: builder.query<SettingsView, void>({
      query: () => "/api/v2/settings",
    }),
    getLogs: builder.query<LogsResponse, LogsQueryArgs | undefined>({
      query: (arg) => {
        const params = new URLSearchParams();
        if (arg?.after !== undefined) params.set("after", String(arg.after));
        if (arg?.level) params.set("level", arg.level);
        if (arg?.scope) params.set("scope", arg.scope);
        if (arg?.q) params.set("q", arg.q);
        if (arg?.limit !== undefined) params.set("limit", String(arg.limit));
        if (arg?.since !== undefined) params.set("since", String(arg.since));
        if (arg?.until !== undefined) params.set("until", String(arg.until));
        const qs = params.toString();
        return qs ? `/api/v2/logs?${qs}` : "/api/v2/logs";
      },
    }),
    getLogVolume: builder.query<LogVolume, LogVolumeArgs>({
      query: ({ range, scope }) => {
        const params = new URLSearchParams({ range });
        if (scope) params.set("scope", scope);
        return `/api/v2/logs/volume?${params.toString()}`;
      },
    }),
    getIncidents: builder.query<IncidentsResponse, { status?: "open" | "resolved" | "all" } | undefined>({
      query: (arg) => {
        const status = arg?.status ?? "all";
        return `/api/incidents?status=${encodeURIComponent(status)}`;
      },
      providesTags: ["Incidents"],
    }),
    getHistory: builder.query<HistoryResponse, { range?: "24h" | "7d"; includeProbes?: boolean } | undefined>({
      query: (arg) => {
        const range = arg?.range ?? "24h";
        const include = arg?.includeProbes ? "1" : "0";
        return `/api/history?range=${encodeURIComponent(range)}&includeProbes=${include}`;
      },
    }),
    getDbTables: builder.query<DbTablesResponse, { table?: string; limit?: number } | undefined>({
      query: (arg) => {
        const params = new URLSearchParams();
        if (arg?.table) params.set("table", arg.table);
        if (arg?.limit) params.set("limit", String(arg.limit));
        const qs = params.toString();
        return qs ? `/api/db/tables?${qs}` : "/api/db/tables";
      },
    }),
    createIntent: builder.mutation<ActionIntent, CreateIntentBody>({
      query: (body) => ({
        url: "/api/v2/actions/intents",
        method: "POST",
        body,
      }),
    }),
    confirmIntent: builder.mutation<ActionStatus, string>({
      query: (intentId) => ({
        url: `/api/v2/actions/intents/${encodeURIComponent(intentId)}/confirm`,
        method: "POST",
      }),
      invalidatesTags: ["Actions"],
    }),
    getAction: builder.query<ActionStatus, string>({
      query: (id) => `/api/v2/actions/${encodeURIComponent(id)}`,
      providesTags: (_res, _err, id) => [{ type: "Actions", id }],
    }),
    listActions: builder.query<ActionStatus[], { limit?: number } | undefined>({
      query: (arg) => `/api/v2/actions?limit=${arg?.limit ?? 20}`,
      providesTags: ["Actions"],
    }),
    runProbe: builder.mutation<OverviewResponse, void>({
      query: () => ({
        url: "/api/cron/run",
        method: "POST",
      }),
      invalidatesTags: ["Summary", "Incidents"],
    }),
  }),
});

export const {
  useGetSummaryQuery,
  useGetNodeQuery,
  useGetContainersQuery,
  useGetNetworkQuery,
  useGetSeedboxQuery,
  useGetBackupsQuery,
  useGetJobsQuery,
  useGetDeviceHistoryQuery,
  useGetDevicesQuery,
  useGetUpdatesQuery,
  useGetSettingsQuery,
  useGetLogsQuery,
  useGetLogVolumeQuery,
  useGetIncidentsQuery,
  useGetHistoryQuery,
  useGetDbTablesQuery,
  useCreateIntentMutation,
  useConfirmIntentMutation,
  useGetActionQuery,
  useListActionsQuery,
  useRunProbeMutation,
} = opsApi;
