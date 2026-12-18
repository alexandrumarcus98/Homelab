import type { HomeDeviceView } from "@contract";
import { Radar, Search, TriangleAlert, X } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { POLL_MS, useGetDevicesQuery, usePollInterval } from "@/app/opsApi";
import { PageHeader } from "@/shell/PageHeader";
import { Badge } from "@/ui/Badge";
import { DeviceDetail } from "./DeviceDetail";
import { DeviceRow } from "./DeviceRow";
import { ago, type DeviceFilter, matchesFilter, matchesQuery, shortId, sortDevices } from "./deviceFormat";

const DISMISS_KEY = "malex-ops-devices-dismissed";

interface Dismissed {
  newIds?: string;
  staleAt?: number;
}

function readDismissed(): Dismissed {
  try {
    return JSON.parse(window.localStorage.getItem(DISMISS_KEY) ?? "{}") as Dismissed;
  } catch {
    return {};
  }
}

function useDismissed(): [Dismissed, (patch: Dismissed) => void] {
  const [state, setState] = useState<Dismissed>(() => readDismissed());
  const update = (patch: Dismissed) => {
    setState((prev) => {
      const next = { ...prev, ...patch };
      try {
        window.localStorage.setItem(DISMISS_KEY, JSON.stringify(next));
      } catch {
        // Storage can be unavailable (private mode); the banner just comes back on reload.
      }
      return next;
    });
  };
  return [state, update];
}

function Banner({ children, onDismiss }: { children: ReactNode; onDismiss: () => void }) {
  return (
    <div
      role="status"
      className="flex items-start gap-gutter-md rounded-md bg-warning-container px-gutter-lg py-gutter-md text-on-warning-container"
    >
      <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <p className="flex-1 text-body-md">{children}</p>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss"
        className="-my-2 -mr-2 inline-flex size-10 shrink-0 items-center justify-center rounded-full hover:bg-on-warning-container/10 cursor-pointer focus-visible:outline-2 focus-visible:outline-current"
      >
        <X aria-hidden="true" className="size-4" />
      </button>
    </div>
  );
}

function StatTile({ label, value, dot, aside }: { label: string; value: ReactNode; dot?: string; aside?: ReactNode }) {
  return (
    <div className="min-w-0 rounded-lg bg-surface-container p-gutter-md sm:p-gutter-lg">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <p className="text-label-lg text-on-surface-variant">{label}</p>
        {dot ? <span aria-hidden="true" className={`size-2 rounded-full ${dot}`} /> : aside}
      </div>
      <p className="num mt-gutter-sm text-headline-lg text-on-surface">{value}</p>
    </div>
  );
}

const FILTERS: { id: DeviceFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "online", label: "Online" },
  { id: "offline", label: "Offline" },
  { id: "new", label: "New" },
];

function DeviceGroup({
  title,
  devices,
  nowSec,
  onOpen,
  aside,
}: {
  title: string;
  devices: HomeDeviceView[];
  nowSec: number;
  onOpen: (id: string) => void;
  aside?: ReactNode;
}) {
  if (devices.length === 0) {
    return null;
  }
  return (
    <section className="space-y-gutter-sm">
      <div className="flex items-baseline justify-between px-1">
        <h2 className="text-label-lg text-on-surface">
          {title} <span className="num text-on-surface-variant">{devices.length}</span>
        </h2>
        {aside}
      </div>
      <ul aria-label={`${title} devices`} className="overflow-hidden rounded-lg bg-surface-container">
        {devices.map((d) => (
          <DeviceRow key={d.id} device={d} nowSec={nowSec} onOpen={onOpen} />
        ))}
      </ul>
    </section>
  );
}

function LoadingState() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading devices"
      className="space-y-gutter-xl motion-safe:animate-pulse"
    >
      <div className="grid grid-cols-3 gap-gutter-md">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-24 rounded-lg bg-surface-container" />
        ))}
      </div>
      <div className="space-y-px overflow-hidden rounded-lg">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="flex h-14 items-center gap-gutter-md bg-surface-container px-gutter-lg">
            <div className="size-9 rounded-md bg-surface-high" />
            <div className="h-3 w-40 rounded-sm bg-surface-high" />
          </div>
        ))}
      </div>
    </div>
  );
}

function EmptyState() {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-gutter-md rounded-lg bg-surface-container px-gutter-xl py-section text-center">
      <span className="flex size-12 items-center justify-center rounded-full bg-surface-high">
        <Radar aria-hidden="true" className="size-6 text-on-surface-variant" />
      </span>
      <h2 className="text-title-md text-on-surface">No agent has reported yet</h2>
      <p className="text-body-md text-on-surface-variant">
        Install the home agent on an always-on machine on your home network. Devices show up here a minute after it
        starts. The setup steps are in <span className="num">home-agent/README.md</span>.
      </p>
    </div>
  );
}

export function DevicesView() {
  const pollMs = usePollInterval(POLL_MS.devices);
  const { data: section, isLoading, error } = useGetDevicesQuery(undefined, { pollingInterval: pollMs });
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<DeviceFilter>("all");
  const [selectedId, setSelectedId] = useState<string | undefined>(undefined);
  const [dismissed, dismiss] = useDismissed();

  const nowSec = Math.floor(Date.now() / 1000);
  const devices = useMemo(() => sortDevices(section?.data?.devices ?? []), [section]);
  const online = devices.filter((d) => d.online);
  const offline = devices.filter((d) => !d.online);
  const newUnknown = devices.filter((d) => d.isNew && !d.named);
  const newKey = newUnknown
    .map((d) => d.id)
    .sort()
    .join(",");
  const stale = section?.reason === "stale";
  const visible = devices.filter((d) => matchesFilter(d, filter) && matchesQuery(d, query));
  const counts: Record<DeviceFilter, number> = {
    all: devices.length,
    online: online.length,
    offline: offline.length,
    new: devices.filter((d) => d.isNew).length,
  };
  const selected = devices.find((d) => d.id === selectedId);

  const header = (
    <PageHeader
      title="Home devices"
      description="Devices on your home network, reported by the home agent. View only."
    />
  );

  if (isLoading) {
    return (
      <div>
        {header}
        <LoadingState />
      </div>
    );
  }
  if (error) {
    return (
      <div>
        {header}
        <div role="alert" className="rounded-md bg-error-container px-4 py-3 text-body-md text-on-error-container">
          {error instanceof Error ? error.message : "Unable to load home devices."}
        </div>
      </div>
    );
  }
  if (!section?.data) {
    return (
      <div>
        {header}
        <EmptyState />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[1200px] space-y-gutter-xl">
      {header}

      {newUnknown.length > 0 && dismissed.newIds !== newKey ? (
        <Banner onDismiss={() => dismiss({ newIds: newKey })}>
          {newUnknown.length === 1 ? (
            <>
              A new unknown device joined the network (<span className="num">{shortId(newUnknown[0].id)}</span>
              {newUnknown[0].vendor ? `, ${newUnknown[0].vendor}` : ""}). First seen{" "}
              {ago(newUnknown[0].firstSeenAt, nowSec)}.
            </>
          ) : (
            <>{newUnknown.length} new unknown devices joined the network in the last 24 hours.</>
          )}
        </Banner>
      ) : null}

      {stale && dismissed.staleAt !== section.updatedAt ? (
        <Banner onDismiss={() => dismiss({ staleAt: section.updatedAt ?? 0 })}>
          Last report was {ago(section.updatedAt, nowSec)}. The home agent may be offline, so this list may be out of
          date.
        </Banner>
      ) : null}

      <div className={["grid grid-cols-3 gap-gutter-md", stale ? "opacity-60" : ""].join(" ")}>
        <StatTile label="Online" value={online.length} dot="bg-success" />
        <StatTile label="Offline" value={offline.length} dot="bg-outline" />
        <StatTile
          label="Last report"
          value={<span className="text-title-md sm:text-headline-lg">{ago(section.updatedAt, nowSec)}</span>}
          aside={<Badge tone={stale ? "warning" : "success"}>{stale ? "Stale" : "Fresh"}</Badge>}
        />
      </div>

      <div className="flex flex-col gap-gutter-md sm:flex-row sm:items-center sm:justify-between">
        <label className="relative block sm:w-72">
          <span className="sr-only">Search devices</span>
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-on-surface-variant"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search name, vendor or ID"
            className="h-11 w-full rounded-full bg-surface-container pr-4 pl-9 text-body-md text-on-surface placeholder:text-on-surface-variant focus-visible:outline-2 focus-visible:outline-primary"
          />
        </label>
        <fieldset className="m-0 flex min-w-0 gap-1 overflow-x-auto border-0 p-0">
          <legend className="sr-only">Filter devices</legend>
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              aria-pressed={filter === f.id}
              onClick={() => setFilter(f.id)}
              className={[
                "inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full px-4 text-label-lg cursor-pointer",
                "transition-colors duration-(--dur-state-change) focus-visible:outline-2 focus-visible:outline-primary",
                filter === f.id
                  ? "bg-inverse-surface text-inverse-on-surface"
                  : "text-on-surface-variant hover:bg-surface-high",
              ].join(" ")}
            >
              {f.label}
              <span className="num text-mono-sm opacity-80">{counts[f.id]}</span>
            </button>
          ))}
        </fieldset>
      </div>

      {visible.length === 0 ? (
        <p className="rounded-lg bg-surface-container px-gutter-lg py-gutter-xl text-center text-body-md text-on-surface-variant">
          {devices.length === 0 ? "The agent hasn't found any devices yet." : "No devices match."}
        </p>
      ) : (
        <div key={filter} className="space-y-gutter-xl motion-safe:animate-fade-in">
          <DeviceGroup
            title="Online"
            devices={visible.filter((d) => d.online)}
            nowSec={nowSec}
            onOpen={setSelectedId}
            aside={<span className="text-body-sm text-on-surface-variant">Last 24 hours</span>}
          />
          <DeviceGroup
            title="Offline"
            devices={visible.filter((d) => !d.online)}
            nowSec={nowSec}
            onOpen={setSelectedId}
          />
        </div>
      )}

      <DeviceDetail device={selected} nowSec={nowSec} onClose={() => setSelectedId(undefined)} />
    </div>
  );
}

export default DevicesView;
