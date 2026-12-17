import type { ActionKind, MaintenanceSummary, QueueItem, ServiceHealth } from "@contract";
import { ExternalLink, Pause, Play, RefreshCw, Search, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { POLL_MS, useGetSeedboxQuery, useGetSettingsQuery, usePollInterval } from "@/app/opsApi";
import { useAction } from "@/app/useAction";
import { fmtBytes, fmtRate, fmtUptimeSec, isSafeHttpUrl } from "@/lib/format";
import { PageHeader } from "@/shell/PageHeader";
import { Badge, type BadgeTone } from "@/ui/Badge";
import { BentoCard } from "@/ui/BentoCard";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { MasterDetail } from "@/ui/MasterDetail";
import { Meter } from "@/ui/Meter";
import { Mono } from "@/ui/Mono";
import { SectionState } from "@/ui/SectionState";

type StatusFilter = "all" | "downloading" | "seeding" | "completed" | "paused" | "stalled";
type SortKey = "queue" | "size" | "speed" | "progress";

function queueStateTone(state: QueueItem["state"]): BadgeTone {
  if (state === "seeding" || state === "completed") return "success";
  if (state === "downloading" || state === "queued") return "info";
  if (state === "stalled") return "warning";
  if (state === "error") return "error";
  return "neutral";
}

function normalizeBoothDownloadsUrl(boothUrl: string | null | undefined): string | null {
  if (!boothUrl || !isSafeHttpUrl(boothUrl)) return null;
  return `${boothUrl.replace(/\/+$/, "")}/downloads`;
}

export interface SeedboxQueueSectionProps {
  queue: QueueItem[];
  boothUrl: string | null;
  onAction: (kind: ActionKind, target: string) => void;
}

export function SeedboxQueueSection({ queue, boothUrl, onAction }: SeedboxQueueSectionProps) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [sortBy, setSortBy] = useState<SortKey>("queue");

  const categories = useMemo(() => {
    const unique = new Set<string>();
    for (const item of queue) {
      if (item.category) unique.add(item.category);
    }
    return Array.from(unique).sort();
  }, [queue]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = queue.filter((item) => {
      if (q && !item.name.toLowerCase().includes(q)) return false;
      if (statusFilter !== "all" && item.state !== statusFilter) return false;
      if (categoryFilter !== "all" && item.category !== categoryFilter) return false;
      return true;
    });

    if (sortBy === "queue") return list;
    const copy = [...list];
    if (sortBy === "size") {
      copy.sort((a, b) => b.sizeBytes - a.sizeBytes);
    } else if (sortBy === "speed") {
      copy.sort((a, b) => b.downBps + b.upBps - (a.downBps + a.upBps));
    } else if (sortBy === "progress") {
      copy.sort((a, b) => b.progress - a.progress);
    }
    return copy;
  }, [categoryFilter, queue, search, sortBy, statusFilter]);

  const downloadsUrl = normalizeBoothDownloadsUrl(boothUrl);

  return (
    <div className="space-y-gutter-md">
      <div className="flex flex-wrap items-center gap-gutter-sm rounded-lg border border-outline-variant bg-surface-container p-gutter-md">
        <div className="relative min-w-48 flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-on-surface-variant"
            aria-hidden="true"
          />
          <input
            type="search"
            aria-label="Search queue"
            placeholder="Filter releases…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full rounded-full border border-outline-variant bg-surface-high py-1.5 pr-3 pl-9 text-body-md text-on-surface placeholder:text-on-surface-variant focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          />
        </div>

        <label className="flex items-center gap-1.5 text-label-sm text-on-surface-variant">
          <span>Status</span>
          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
            className="rounded-full border border-outline-variant bg-surface-high px-3 py-1.5 text-body-sm text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            <option value="all">All</option>
            <option value="downloading">Downloading</option>
            <option value="seeding">Seeding</option>
            <option value="completed">Completed</option>
            <option value="paused">Paused</option>
            <option value="stalled">Stalled</option>
          </select>
        </label>

        <label className="flex items-center gap-1.5 text-label-sm text-on-surface-variant">
          <span>Sort</span>
          <select
            aria-label="Sort queue"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortKey)}
            className="rounded-full border border-outline-variant bg-surface-high px-3 py-1.5 text-body-sm text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            <option value="queue">Queue</option>
            <option value="size">Size</option>
            <option value="speed">Speed</option>
            <option value="progress">Progress</option>
          </select>
        </label>

        {categories.length > 0 ? (
          <fieldset aria-label="Category filters" className="m-0 flex flex-wrap items-center gap-1.5 border-0 p-0">
            <button
              type="button"
              aria-pressed={categoryFilter === "all"}
              onClick={() => setCategoryFilter("all")}
              className={[
                "rounded-full px-3 py-1 text-label-sm cursor-pointer transition-colors duration-(--dur-state-change)",
                categoryFilter === "all"
                  ? "bg-primary text-on-primary"
                  : "border border-outline-variant bg-surface-high text-on-surface-variant hover:bg-surface-highest",
              ].join(" ")}
            >
              All categories
            </button>
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                aria-pressed={categoryFilter === cat}
                onClick={() => setCategoryFilter(cat)}
                className={[
                  "rounded-full px-3 py-1 text-label-sm cursor-pointer transition-colors duration-(--dur-state-change)",
                  categoryFilter === cat
                    ? "bg-primary text-on-primary"
                    : "border border-outline-variant bg-surface-high text-on-surface-variant hover:bg-surface-highest",
                ].join(" ")}
              >
                {cat}
              </button>
            ))}
          </fieldset>
        ) : null}
      </div>

      <MasterDetail
        items={filtered}
        getId={(item) => item.id}
        label="Seedbox queue"
        emptyText="No transfers match the active filters."
        renderRow={(item) => (
          <div className="flex items-center justify-between gap-gutter-md">
            <div className="min-w-0">
              <p className="truncate text-title-md text-on-surface">{item.name}</p>
              <p className="num truncate text-mono-sm text-on-surface-variant">
                {item.category || "uncategorized"} · {fmtBytes(item.sizeBytes)} · {Math.round(item.progress * 100)}%
                {item.downBps > 0 ? ` · ↓ ${fmtRate(item.downBps)}` : ""}
                {item.upBps > 0 ? ` · ↑ ${fmtRate(item.upBps)}` : ""}
              </p>
            </div>
            <Badge tone={queueStateTone(item.state)}>{item.state}</Badge>
          </div>
        )}
        renderDetail={(item) => {
          const pct = Math.round(item.progress * 100);
          const isPaused = item.state === "paused";
          return (
            <Card title={item.name} actions={<Badge tone={queueStateTone(item.state)}>{item.state}</Badge>}>
              <div className="space-y-gutter-lg">
                <div className="space-y-1.5">
                  <div className="flex justify-between text-body-sm">
                    <span className="text-on-surface-variant">Progress</span>
                    <Mono size="sm">{pct}%</Mono>
                  </div>
                  <Meter
                    value={pct}
                    max={100}
                    label="Transfer progress"
                    tone={item.state === "error" ? "error" : pct >= 100 ? "success" : "neutral"}
                  />
                </div>

                <dl className="grid grid-cols-2 gap-gutter-md rounded-md bg-surface-low p-gutter-md">
                  <div>
                    <dt className="text-label-sm text-on-surface-variant">Category</dt>
                    <dd className="text-body-md text-on-surface">{item.category || "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-label-sm text-on-surface-variant">Size</dt>
                    <dd className="num text-mono-sm text-on-surface">{fmtBytes(item.sizeBytes)}</dd>
                  </div>
                  <div>
                    <dt className="text-label-sm text-on-surface-variant">Seeds / Peers</dt>
                    <dd className="num text-mono-sm text-on-surface">
                      {item.seeds} / {item.peers}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-label-sm text-on-surface-variant">ETA</dt>
                    <dd className="num text-mono-sm text-on-surface">{fmtUptimeSec(item.etaSec)}</dd>
                  </div>
                  <div>
                    <dt className="text-label-sm text-on-surface-variant">Ratio</dt>
                    <dd className="num text-mono-sm text-on-surface">{item.ratio.toFixed(2)}</dd>
                  </div>
                  <div>
                    <dt className="text-label-sm text-on-surface-variant">Speed</dt>
                    <dd className="num text-mono-sm text-on-surface">
                      ↓ {fmtRate(item.downBps)} · ↑ {fmtRate(item.upBps)}
                    </dd>
                  </div>
                </dl>

                <div className="flex flex-wrap items-center gap-gutter-sm">
                  {isPaused ? (
                    <Button variant="primary" icon={Play} onClick={() => onAction("seedbox.resume", item.id)}>
                      Resume
                    </Button>
                  ) : (
                    <Button variant="secondary" icon={Pause} onClick={() => onAction("seedbox.pause", item.id)}>
                      Pause
                    </Button>
                  )}

                  {downloadsUrl ? (
                    <a
                      href={downloadsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-full border border-outline-variant bg-surface-container px-4 py-2 text-label-lg text-on-surface hover:bg-surface-low focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                    >
                      <span>Open in Booth</span>
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  ) : null}
                </div>
              </div>
            </Card>
          );
        }}
      />
    </div>
  );
}

export function SeedboxServicesCard({ services }: { services: ServiceHealth[] }) {
  const okCount = services.filter((s) => s.ok).length;
  return (
    <Card
      title="Services & indexers (*arr)"
      actions={
        <Badge tone={okCount === services.length ? "success" : "warning"}>
          {okCount} / {services.length} Healthy
        </Badge>
      }
    >
      {services.length > 0 ? (
        <ul className="divide-y divide-outline-variant">
          {services.map((svc) => (
            <li
              key={svc.name}
              className="flex flex-wrap items-center justify-between gap-gutter-sm py-2.5 first:pt-0 last:pb-0"
            >
              <div>
                <p className="text-title-md text-on-surface">{svc.name}</p>
                <p className="num text-mono-sm text-on-surface-variant">
                  {svc.version ? `v${svc.version}` : "version unknown"} ·{" "}
                  {svc.latencyMs !== null ? `${svc.latencyMs} ms` : "no response"}
                </p>
              </div>
              <Badge tone={svc.ok ? "success" : "error"}>{svc.ok ? "Healthy" : "Down"}</Badge>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-body-md text-on-surface-variant">No *arr services reported.</p>
      )}
    </Card>
  );
}

export function SeedboxMaintenanceCard({
  maintenance,
  onAction,
}: {
  maintenance: MaintenanceSummary;
  onAction: (kind: ActionKind, target: string) => void;
}) {
  return (
    <Card title="Queue & cleanup">
      <div className="space-y-gutter-md">
        <div className="flex flex-wrap gap-2">
          <Badge tone={maintenance.stalled > 0 ? "warning" : "success"}>
            <Mono size="sm">{maintenance.stalled}</Mono> stalled
          </Badge>
          <Badge tone={maintenance.arrWarnings > 0 ? "warning" : "success"}>
            <Mono size="sm">{maintenance.arrWarnings}</Mono> *arr warnings
          </Badge>
          <Badge tone={maintenance.duplicates > 0 ? "warning" : "neutral"}>
            <Mono size="sm">{maintenance.duplicates}</Mono> duplicates
          </Badge>
        </div>

        {maintenance.items.length > 0 ? (
          <ul className="divide-y divide-outline-variant">
            {maintenance.items.map((item) => (
              <li
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-gutter-md py-3 first:pt-0 last:pb-0"
              >
                <div className="min-w-0">
                  <p className="truncate text-title-md text-on-surface">{item.title}</p>
                  <p className="text-body-sm text-on-surface-variant">
                    <span className="uppercase">{item.source}</span> · {item.message}
                  </p>
                </div>
                <Button
                  variant="secondary"
                  icon={Trash2}
                  onClick={() => onAction("seedbox.blacklist_research", item.id)}
                >
                  Blacklist & re-search
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-body-md text-on-surface-variant">No cleanup items require attention.</p>
        )}
      </div>
    </Card>
  );
}

export function SeedboxView() {
  const pollMs = usePollInterval(POLL_MS.seedbox);
  const {
    data: section,
    isLoading,
    isFetching,
    error,
    refetch,
  } = useGetSeedboxQuery(undefined, {
    pollingInterval: pollMs,
  });
  const { data: settings } = useGetSettingsQuery();
  const action = useAction();

  return (
    <div className="space-y-gutter-xl">
      <PageHeader
        title="Seedbox & Downloads"
        description="qBittorrent transfer queue, *arr service health, and cleanup actions."
        actions={
          <Button variant="secondary" icon={RefreshCw} busy={isFetching} onClick={() => void refetch()}>
            Refresh
          </Button>
        }
      />

      <SectionState section={section} isLoading={isLoading} error={error} title="Seedbox telemetry">
        {(snap) => {
          const syncToMediaCount = snap.queue.filter(
            (q) => q.state === "completed" && ["movies", "tv"].includes(q.category.toLowerCase()),
          ).length;

          return (
            <div className="space-y-gutter-xl">
              <div className="grid grid-cols-1 gap-gutter-xl md:grid-cols-3">
                <BentoCard tone="amber" title="qBittorrent speed">
                  <p className="num text-headline-lg">↓ {fmtRate(snap.downBps)}</p>
                  <p className="num text-mono-md opacity-80">↑ {fmtRate(snap.upBps)}</p>
                </BentoCard>

                <BentoCard tone="lilac" title="Seedbox space">
                  <p className="num text-display-lg">{snap.freeBytes !== null ? fmtBytes(snap.freeBytes) : "—"}</p>
                  <p className="text-body-sm opacity-80">free</p>
                </BentoCard>

                <BentoCard tone="olive" title="Sync to media">
                  <p className="num text-display-lg">{syncToMediaCount}</p>
                  <p className="text-body-sm opacity-80">completed movies & TV items</p>
                </BentoCard>
              </div>

              <SeedboxQueueSection
                queue={snap.queue}
                boothUrl={settings?.links.boothUrl ?? null}
                onAction={action.start}
              />

              <div className="grid grid-cols-1 gap-gutter-xl xl:grid-cols-12">
                <div className="xl:col-span-6">
                  <SeedboxServicesCard services={snap.services} />
                </div>
                <div className="xl:col-span-6">
                  <SeedboxMaintenanceCard maintenance={snap.maintenance} onAction={action.start} />
                </div>
              </div>
            </div>
          );
        }}
      </SectionState>

      {action.dialog}
    </div>
  );
}

export default SeedboxView;
