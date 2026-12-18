import type { HomeDeviceHistory, HomeDeviceView } from "@contract";
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { useGetDeviceHistoryQuery } from "@/app/opsApi";
import { fmtTime } from "@/lib/format";
import { ago, displayName, KIND_ICON, KIND_LABEL, shortId } from "./deviceFormat";

interface DayRow {
  key: string;
  label: string;
  /** 24 local hours; null where the hour is outside the 7-day window or still in the future. */
  slots: (boolean | null)[];
  online: number;
  known: number;
}

/** Group 168 hourly flags into local calendar days, newest first, at most 7 rows. */
export function groupByLocalDay(history: HomeDeviceHistory, nowSec: number): DayRow[] {
  const rows = new Map<string, DayRow>();
  const today = new Date(nowSec * 1000).toDateString();
  history.hours.forEach((on, i) => {
    const at = new Date((history.fromHour + i * 3600) * 1000);
    const key = at.toDateString();
    let row = rows.get(key);
    if (!row) {
      row = {
        key,
        label: key === today ? "Today" : at.toLocaleDateString([], { weekday: "short" }),
        slots: Array.from({ length: 24 }, () => null),
        online: 0,
        known: 0,
      };
      rows.set(key, row);
    }
    row.slots[at.getHours()] = on;
    row.known += 1;
    if (on) row.online += 1;
  });
  return [...rows.values()].reverse().slice(0, 7);
}

function pct(online: number, known: number): string {
  return known > 0 ? `${Math.round((online / known) * 100)}%` : "—";
}

function WeekGrid({ id, nowSec }: { id: string; nowSec: number }) {
  const { data, isLoading, error } = useGetDeviceHistoryQuery(id);
  if (isLoading) {
    return (
      <div
        role="status"
        aria-label="Loading history"
        className="h-40 rounded-md bg-surface-high motion-safe:animate-pulse"
      />
    );
  }
  if (error || !data) {
    return <p className="text-body-sm text-on-surface-variant">History isn't available for this device yet.</p>;
  }
  const days = groupByLocalDay(data, nowSec);
  const online = days.reduce((n, d) => n + d.online, 0);
  const known = days.reduce((n, d) => n + d.known, 0);

  return (
    <section aria-labelledby="device-week-title" className="space-y-gutter-md">
      <div className="flex items-baseline justify-between">
        <h3 id="device-week-title" className="text-label-lg text-on-surface">
          7-day presence
        </h3>
        <span className="num text-mono-sm text-on-surface-variant">{pct(online, known)} avg</span>
      </div>
      <ul className="space-y-1.5">
        {days.map((day) => (
          <li key={day.key} className="flex items-center gap-gutter-md">
            <span className="w-12 shrink-0 text-body-sm text-on-surface-variant">{day.label}</span>
            <span
              role="img"
              aria-label={`${day.label}: online ${pct(day.online, day.known)} of tracked hours`}
              className="grid flex-1 grid-cols-24 gap-px"
            >
              {day.slots.map((on, h) => (
                <span
                  key={h}
                  className={[
                    "h-3 rounded-[2px]",
                    on === null ? "bg-surface-high/50" : on ? "bg-success" : "bg-outline-variant",
                  ].join(" ")}
                />
              ))}
            </span>
            <span className="num w-10 shrink-0 text-right text-mono-sm text-on-surface-variant">
              {pct(day.online, day.known)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export interface DeviceDetailProps {
  device: HomeDeviceView | undefined;
  nowSec: number;
  onClose: () => void;
}

export function DeviceDetail({ device, nowSec, onClose }: DeviceDetailProps) {
  const Icon = device ? KIND_ICON[device.kind] : null;
  return (
    <Dialog.Root open={device !== undefined} onOpenChange={(open) => (open ? undefined : onClose())}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-rail/50 motion-safe:animate-fade-in" />
        <Dialog.Content
          aria-describedby={undefined}
          className={[
            "fixed z-50 flex flex-col overflow-y-auto bg-surface-container text-on-surface shadow-xl focus:outline-none",
            "inset-x-0 bottom-0 max-h-[85dvh] rounded-t-xl motion-safe:animate-sheet-up",
            "sm:inset-x-auto sm:inset-y-0 sm:right-0 sm:max-h-none sm:w-[420px] sm:rounded-none sm:motion-safe:animate-sheet-right",
          ].join(" ")}
        >
          {device && Icon ? (
            <div className="space-y-gutter-xl p-gutter-xl">
              <div
                aria-hidden="true"
                className="mx-auto -mt-gutter-md h-1 w-10 rounded-full bg-outline-variant sm:hidden"
              />
              <div className="flex items-start justify-between gap-gutter-md">
                <div className="flex min-w-0 items-center gap-gutter-md">
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-surface-high">
                    <Icon aria-hidden="true" className="size-5" />
                  </span>
                  <div className="min-w-0">
                    <Dialog.Title className="truncate text-title-md text-on-surface">
                      {displayName(device)}
                    </Dialog.Title>
                    <p className="truncate text-body-sm text-on-surface-variant">
                      {[KIND_LABEL[device.kind], device.vendor].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                </div>
                <Dialog.Close asChild>
                  <button
                    type="button"
                    aria-label="Close details"
                    className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-on-surface-variant hover:bg-surface-high cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
                  >
                    <X aria-hidden="true" className="size-5" />
                  </button>
                </Dialog.Close>
              </div>

              <dl className="grid grid-cols-2 gap-gutter-lg rounded-md bg-surface-high p-gutter-lg">
                <div>
                  <dt className="text-label-sm text-on-surface-variant">Short ID</dt>
                  <dd className="num text-mono-md">{shortId(device.id)}</dd>
                </div>
                <div>
                  <dt className="text-label-sm text-on-surface-variant">Status</dt>
                  <dd className={device.online ? "text-success" : "text-on-surface-variant"}>
                    {device.online ? "Online" : device.usuallyOnline ? "Offline, usually online" : "Offline"}
                  </dd>
                </div>
                <div>
                  <dt className="text-label-sm text-on-surface-variant">First seen</dt>
                  <dd className="num text-mono-md">
                    {device.firstSeenAt ? fmtTime(device.firstSeenAt) : "Before tracking began"}
                  </dd>
                </div>
                <div>
                  <dt className="text-label-sm text-on-surface-variant">Last seen</dt>
                  <dd className="num text-mono-md">{device.online ? "Now" : ago(device.lastSeenAt, nowSec)}</dd>
                </div>
              </dl>

              <WeekGrid id={device.id} nowSec={nowSec} />

              {device.named ? null : (
                <p className="text-body-sm text-on-surface-variant">
                  To name this device, add it to the home agent's config on the home machine.
                </p>
              )}
            </div>
          ) : null}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
