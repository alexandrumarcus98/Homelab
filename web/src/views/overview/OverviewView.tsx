import { useMemo } from "react";
import {
  POLL_MS,
  useGetBackupsQuery,
  useGetHistoryQuery,
  useGetIncidentsQuery,
  useGetJobsQuery,
  useGetSummaryQuery,
  usePollInterval,
} from "@/app/opsApi";
import { useAction } from "@/app/useAction";
import { fmtBytes, fmtCompactNumber, fmtTime, fmtUtcClock } from "@/lib/format";
import { useScopes } from "@/lib/scope";
import { PageHeader } from "@/shell/PageHeader";
import { BentoCard } from "@/ui/BentoCard";
import { Card } from "@/ui/Card";
import { MasterDetail } from "@/ui/MasterDetail";
import { Mono } from "@/ui/Mono";
import { SectionState } from "@/ui/SectionState";
import { Sparkline } from "@/ui/Sparkline";
import { StatusDot } from "@/ui/StatusDot";
import { NodeInspector } from "./NodeInspector";
import { OpsTimeline } from "./OpsTimeline";

export function OverviewView() {
  const summaryPoll = usePollInterval(POLL_MS.summary);
  const {
    data: summary,
    isLoading: summaryLoading,
    error: summaryError,
  } = useGetSummaryQuery(undefined, {
    pollingInterval: summaryPoll,
  });
  const { data: history } = useGetHistoryQuery({ range: "24h", includeProbes: true });
  const { data: jobsSection } = useGetJobsQuery();
  const { data: backupsSection, isLoading: backupsLoading, error: backupsError } = useGetBackupsQuery();
  const { data: incidentsData } = useGetIncidentsQuery({ status: "all" });

  const { matches } = useScopes();
  const action = useAction();

  const filteredNodes = useMemo(
    () => (summary?.nodes ?? []).filter((node) => matches(node.scopes)),
    [matches, summary?.nodes],
  );

  const probeLatencies = useMemo(
    () => (history?.probeSeries ?? []).map((p) => p.ms).filter((ms) => Number.isFinite(ms)),
    [history?.probeSeries],
  );

  const vpsNode = summary?.nodes.find((n) => n.kind === "vps");
  const seedboxNode = summary?.nodes.find((n) => n.kind === "seedbox");
  const peakSpikeMs = probeLatencies.length > 0 ? Math.round(Math.max(...probeLatencies)) : null;

  const up = summary?.status.up ?? 0;
  const total = summary?.status.total ?? 0;

  return (
    <div className="space-y-gutter-xl">
      <PageHeader
        title="Infrastructure Overview"
        description={summary?.headline ?? "Live node health, traffic, latencies, and maintenance timeline."}
      />

      <section className="rounded-lg border border-outline-variant bg-surface-container px-gutter-xl py-gutter-lg">
        <div className="flex flex-wrap items-baseline justify-between gap-gutter-sm">
          <h2 className="font-display text-headline-lg text-on-surface">
            System status: {up} of {total} nodes online
          </h2>
          <Mono size="sm" className="text-on-surface-variant">
            {summary?.generatedAt ? `Synced ${fmtUtcClock(summary.generatedAt)}` : "Synced —"}
          </Mono>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-gutter-xl sm:grid-cols-2 xl:grid-cols-4">
        <BentoCard tone="amber" title="HTTP & traffic">
          <SectionState bare section={summary?.traffic} isLoading={summaryLoading} error={summaryError}>
            {(traffic) => (
              <div className="space-y-gutter-md">
                <div>
                  <p className="num text-display-lg">{fmtCompactNumber(traffic.requestsPerHour)}</p>
                  <p className="text-body-sm opacity-80">requests / hr</p>
                </div>
                <Sparkline points={probeLatencies} />
                <div className="flex items-center justify-between text-body-sm">
                  <span>
                    p95 <Mono size="sm">{traffic.p95Ms !== null ? `${traffic.p95Ms} ms` : "—"}</Mono>
                  </span>
                  <span>
                    5xx <Mono size="sm">{traffic.errors5xx}</Mono>
                  </span>
                </div>
              </div>
            )}
          </SectionState>
        </BentoCard>

        <BentoCard tone="lilac" title="Latency & logs">
          <SectionState bare section={summary?.logs} isLoading={summaryLoading} error={summaryError}>
            {(logs) => (
              <div className="space-y-gutter-md">
                <div>
                  <p className="num text-display-lg">{logs.linesPerMin}</p>
                  <p className="text-body-sm opacity-80">log lines / min</p>
                </div>
                <dl className="grid grid-cols-2 gap-2 text-body-sm">
                  <div>
                    <dt className="opacity-75">VPS avg</dt>
                    <dd className="num font-semibold">
                      {vpsNode?.latencyMs !== null && vpsNode?.latencyMs !== undefined
                        ? `${vpsNode.latencyMs} ms`
                        : "—"}
                    </dd>
                  </div>
                  <div>
                    <dt className="opacity-75">Seedbox</dt>
                    <dd className="num font-semibold">
                      {seedboxNode?.latencyMs !== null && seedboxNode?.latencyMs !== undefined
                        ? `${seedboxNode.latencyMs} ms`
                        : "—"}
                    </dd>
                  </div>
                  <div className="col-span-2">
                    <dt className="opacity-75">Peak spike</dt>
                    <dd className="num font-semibold">{peakSpikeMs !== null ? `${peakSpikeMs} ms` : "—"}</dd>
                  </div>
                </dl>
              </div>
            )}
          </SectionState>
        </BentoCard>

        <BentoCard tone="olive" title="Infra & DB">
          <SectionState bare section={backupsSection} isLoading={backupsLoading} error={backupsError}>
            {(backups) => {
              const dbs = backups.databases;
              const passing = dbs.filter((d) => d.checkOk === true).length;
              const failing = dbs.filter((d) => d.checkOk === false).length;
              const unchecked = dbs.length - passing - failing;
              const totalBytes = dbs.reduce((sum, d) => sum + (d.sizeBytes ?? 0), 0);
              return (
                <div className="space-y-gutter-md">
                  <div>
                    <p className="num text-display-lg">
                      {passing}/{dbs.length}
                    </p>
                    <p className="text-body-sm opacity-80">databases passing checks</p>
                  </div>
                  <dl className="grid grid-cols-3 gap-2 text-body-sm">
                    <div>
                      <dt className="opacity-75">Failing</dt>
                      <dd className="num font-semibold">{failing}</dd>
                    </div>
                    <div>
                      <dt className="opacity-75">Unchecked</dt>
                      <dd className="num font-semibold">{unchecked}</dd>
                    </div>
                    <div>
                      <dt className="opacity-75">Total size</dt>
                      <dd className="num font-semibold">{totalBytes > 0 ? fmtBytes(totalBytes) : "—"}</dd>
                    </div>
                  </dl>
                </div>
              );
            }}
          </SectionState>
        </BentoCard>

        <BentoCard tone="sky" title="Backups & disk">
          <SectionState bare section={summary?.backups} isLoading={summaryLoading} error={summaryError}>
            {(backups) => (
              <div className="space-y-gutter-md">
                <div>
                  <p className="num text-display-lg">
                    {backups.vpsDiskUsedPct !== null ? `${backups.vpsDiskUsedPct}%` : "—"}
                  </p>
                  <p className="text-body-sm opacity-80">VPS disk used</p>
                </div>
                <dl className="space-y-1 text-body-sm">
                  <div className="flex justify-between">
                    <dt className="opacity-75">Seedbox free</dt>
                    <dd className="num font-semibold">
                      {backups.seedboxFreeBytes !== null ? fmtBytes(backups.seedboxFreeBytes) : "—"}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="opacity-75">Last snapshot</dt>
                    <dd className="num font-semibold">{fmtTime(backups.lastSnapshotAt)}</dd>
                  </div>
                </dl>
              </div>
            )}
          </SectionState>
        </BentoCard>
      </div>

      <div className="grid grid-cols-1 gap-gutter-xl xl:grid-cols-12">
        <div className="space-y-gutter-md xl:col-span-8">
          <h2 className="font-display text-headline-md text-on-surface">Nodes & websites</h2>
          {summaryLoading ? (
            <Card className="animate-pulse">
              <div className="h-24 rounded-md bg-surface-container" />
            </Card>
          ) : (
            <MasterDetail
              items={filteredNodes}
              getId={(n) => n.id}
              label="Nodes and websites"
              emptyText="No nodes match the current scope filter."
              renderRow={(node) => (
                <div className="flex items-center justify-between gap-gutter-md">
                  <div className="flex min-w-0 items-center gap-3">
                    <StatusDot health={node.health} />
                    <div className="min-w-0">
                      <p className="truncate text-title-md text-on-surface">{node.label}</p>
                      <p className="truncate text-body-sm text-on-surface-variant">{node.detail}</p>
                    </div>
                  </div>
                  <Mono size="sm" className="shrink-0 text-on-surface-variant">
                    {node.latencyMs !== null ? `${node.latencyMs} ms` : "—"}
                  </Mono>
                </div>
              )}
              renderDetail={(node) => <NodeInspector node={node} onAction={action.start} />}
            />
          )}
        </div>

        <div className="xl:col-span-4">
          <OpsTimeline
            nowSec={summary?.generatedAt ?? Math.floor(Date.now() / 1000)}
            jobsSection={jobsSection}
            backupsSection={backupsSection}
            incidents={incidentsData?.incidents ?? []}
            onRunFullCheck={action.start}
          />
        </div>
      </div>

      {action.dialog}
    </div>
  );
}

export default OverviewView;
