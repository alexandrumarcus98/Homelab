import type { PendingUpdate } from "@contract";
import * as Tabs from "@radix-ui/react-tabs";
import { Link } from "@tanstack/react-router";
import { ExternalLink } from "lucide-react";
import { useMemo, useState } from "react";
import { POLL_MS, useGetHistoryQuery, useGetIncidentsQuery, useGetUpdatesQuery, usePollInterval } from "@/app/opsApi";
import type { IncidentRow } from "@/app/v1-types";
import { fmtDurationPrecise, fmtTime } from "@/lib/format";
import { useScopes } from "@/lib/scope";
import { PageHeader } from "@/shell/PageHeader";
import { Badge, type BadgeTone } from "@/ui/Badge";
import { BentoCard } from "@/ui/BentoCard";
import { Card } from "@/ui/Card";
import { Mono } from "@/ui/Mono";
import { SectionState } from "@/ui/SectionState";

const THIRTY_DAYS_SEC = 30 * 86_400;

type IncidentTab = "open" | "resolved" | "all";

const UPDATE_KIND_ORDER: PendingUpdate["kind"][] = ["security", "container", "runtime", "package"];

const UPDATE_KIND_META: Record<PendingUpdate["kind"], { label: string; tone: BadgeTone }> = {
  security: { label: "Security", tone: "error" },
  container: { label: "Container", tone: "info" },
  runtime: { label: "Runtime", tone: "warning" },
  package: { label: "Package", tone: "neutral" },
};

export function computeMttr30dSec(incidents: IncidentRow[], nowSec: number): number | null {
  const cutoff = nowSec - THIRTY_DAYS_SEC;
  const durations = incidents
    .filter(
      (i) =>
        i.status === "resolved" && i.resolved_at !== null && i.resolved_at >= i.opened_at && i.resolved_at >= cutoff,
    )
    .map((i) => (i.resolved_at as number) - i.opened_at);

  if (durations.length === 0) return null;
  const sum = durations.reduce((a, b) => a + b, 0);
  return Math.floor(sum / durations.length);
}

export function IncidentsView() {
  const [tab, setTab] = useState<IncidentTab>("open");
  const updatesPoll = usePollInterval(POLL_MS.updates);

  const { data: incidentsData, isLoading: incLoading } = useGetIncidentsQuery({ status: "all" });
  const {
    data: updatesSection,
    isLoading: updLoading,
    error: updError,
  } = useGetUpdatesQuery(undefined, {
    pollingInterval: updatesPoll,
  });
  const { data: history } = useGetHistoryQuery({ range: "7d", includeProbes: true });
  const { matches } = useScopes();

  const nowSec = Math.floor(Date.now() / 1000);
  const allIncidents = incidentsData?.incidents ?? [];

  const scopedIncidents = useMemo(() => allIncidents.filter((inc) => matches([inc.source])), [allIncidents, matches]);

  const openIncidents = useMemo(() => scopedIncidents.filter((i) => i.status === "open"), [scopedIncidents]);
  const resolvedIncidents = useMemo(() => scopedIncidents.filter((i) => i.status === "resolved"), [scopedIncidents]);

  const tabIncidents = useMemo(() => {
    if (tab === "open") return openIncidents;
    if (tab === "resolved") return resolvedIncidents;
    return scopedIncidents;
  }, [openIncidents, resolvedIncidents, scopedIncidents, tab]);

  const mttrSec = useMemo(() => computeMttr30dSec(allIncidents, nowSec), [allIncidents, nowSec]);

  const availabilityPct = useMemo(() => {
    const probes = history?.probeSeries ?? [];
    if (probes.length === 0) return null;
    const ok = probes.filter((p) => p.ok).length;
    return ((ok / probes.length) * 100).toFixed(2);
  }, [history?.probeSeries]);

  const groupedUpdates = useMemo(() => {
    const items = (updatesSection?.data ?? []).filter((u) => matches([u.nodeId]));
    const groups = new Map<PendingUpdate["kind"], PendingUpdate[]>();
    for (const kind of UPDATE_KIND_ORDER) {
      groups.set(kind, []);
    }
    for (const u of items) {
      groups.get(u.kind)?.push(u);
    }
    return groups;
  }, [matches, updatesSection?.data]);

  const allUpdates = updatesSection?.data ?? [];
  const securityCount = allUpdates.filter((u) => u.kind === "security").length;

  return (
    <div className="space-y-gutter-xl">
      <PageHeader
        title="Incidents & Updates"
        description="Open and resolved incidents plus pending host and container updates."
      />

      <div className="grid grid-cols-1 gap-gutter-xl md:grid-cols-3">
        <BentoCard tone="amber" title="Open alerts">
          <p className="num text-display-lg">{openIncidents.length}</p>
          <p className="truncate text-body-sm opacity-80">{openIncidents[0]?.title ?? "No active alerts"}</p>
        </BentoCard>

        <BentoCard tone="lilac" title="Pending updates">
          <SectionState bare section={updatesSection} isLoading={updLoading} error={updError}>
            {() => (
              <div>
                <p className="num text-display-lg">{allUpdates.length} pending</p>
                <p className="text-body-sm opacity-80">
                  <Mono size="sm">{securityCount}</Mono> security
                </p>
              </div>
            )}
          </SectionState>
        </BentoCard>

        <BentoCard tone="olive" title="30d MTTR">
          <p className="num text-display-lg">{mttrSec !== null ? fmtDurationPrecise(mttrSec) : "—"}</p>
          <p className="num text-mono-sm opacity-80">
            {availabilityPct !== null ? `${availabilityPct}% availability` : "Availability pending"}
          </p>
        </BentoCard>
      </div>

      <div className="grid grid-cols-1 gap-gutter-xl xl:grid-cols-12">
        <div className="xl:col-span-7">
          <Card title="Incident log">
            <Tabs.Root value={tab} onValueChange={(v) => setTab(v as IncidentTab)}>
              <Tabs.List
                aria-label="Filter incidents"
                className="mb-gutter-md inline-flex rounded-full bg-surface-container p-1"
              >
                {(
                  [
                    { id: "open", label: `Open (${openIncidents.length})` },
                    { id: "resolved", label: `Resolved (${resolvedIncidents.length})` },
                    { id: "all", label: `All (${scopedIncidents.length})` },
                  ] as const
                ).map((item) => (
                  <Tabs.Trigger
                    key={item.id}
                    value={item.id}
                    className="rounded-full px-3.5 py-1.5 text-label-sm text-on-surface-variant cursor-pointer transition-colors duration-(--dur-state-change) data-[state=active]:bg-primary data-[state=active]:text-on-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                  >
                    {item.label}
                  </Tabs.Trigger>
                ))}
              </Tabs.List>

              <Tabs.Content value={tab} className="focus:outline-none">
                {incLoading ? (
                  <div className="h-24 animate-pulse rounded-md bg-surface-container" />
                ) : tabIncidents.length > 0 ? (
                  <ul className="divide-y divide-outline-variant">
                    {tabIncidents.map((inc) => {
                      const resolvedDur =
                        inc.resolved_at !== null && inc.resolved_at >= inc.opened_at
                          ? fmtDurationPrecise(inc.resolved_at - inc.opened_at)
                          : null;
                      return (
                        <li key={inc.id} className="space-y-2 py-3 first:pt-0 last:pb-0">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-title-md text-on-surface">{inc.title}</p>
                              <p className="num text-mono-sm text-on-surface-variant">
                                {inc.source} · opened {fmtTime(inc.opened_at)}
                                {resolvedDur ? ` · resolved in ${resolvedDur}` : ""}
                              </p>
                            </div>
                            <Badge tone={inc.status === "open" ? "error" : "success"}>{inc.status}</Badge>
                          </div>

                          {inc.detail ? <p className="text-body-sm text-on-surface-variant">{inc.detail}</p> : null}

                          <div>
                            <Link
                              to="/logs"
                              search={{ scope: inc.source }}
                              className="inline-flex items-center gap-1 text-label-sm text-tertiary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary rounded-sm"
                            >
                              <span>Inspect logs</span>
                              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                            </Link>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="py-4 text-body-md text-on-surface-variant">
                    No {tab === "all" ? "" : `${tab} `}incidents in this view.
                  </p>
                )}
              </Tabs.Content>
            </Tabs.Root>
          </Card>
        </div>

        <div className="xl:col-span-5">
          <SectionState section={updatesSection} isLoading={updLoading} error={updError} title="Pending updates">
            {() => {
              const totalScoped = UPDATE_KIND_ORDER.reduce(
                (acc, kind) => acc + (groupedUpdates.get(kind)?.length ?? 0),
                0,
              );
              return (
                <Card title="Pending updates">
                  {totalScoped > 0 ? (
                    <div className="space-y-gutter-lg">
                      {UPDATE_KIND_ORDER.map((kind) => {
                        const list = groupedUpdates.get(kind) ?? [];
                        if (list.length === 0) return null;
                        const meta = UPDATE_KIND_META[kind];
                        return (
                          <div key={kind} className="space-y-2">
                            <div className="flex items-center justify-between">
                              <Badge tone={meta.tone}>{meta.label}</Badge>
                              <Mono size="sm" className="text-on-surface-variant">
                                {list.length}
                              </Mono>
                            </div>
                            <ul className="divide-y divide-outline-variant rounded-md border border-outline-variant bg-surface-high px-gutter-md">
                              {list.map((u) => (
                                <li
                                  key={`${u.nodeId}:${u.kind}:${u.name}`}
                                  className="flex items-center justify-between gap-2 py-2 text-mono-sm"
                                >
                                  <div className="min-w-0">
                                    <p className="num truncate font-semibold text-on-surface">{u.name}</p>
                                    <p className="num text-on-surface-variant">{u.nodeId}</p>
                                  </div>
                                  <Mono size="sm" className="shrink-0 text-on-surface-variant">
                                    {u.from} → {u.to}
                                  </Mono>
                                </li>
                              ))}
                            </ul>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-body-md text-on-surface-variant">No pending updates reported.</p>
                  )}
                </Card>
              );
            }}
          </SectionState>
        </div>
      </div>
    </div>
  );
}

export default IncidentsView;
