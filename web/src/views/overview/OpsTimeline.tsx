import type { ActionKind, BackupsInfo, Job, Section } from "@contract";
import { Calendar, Play } from "lucide-react";
import { useMemo } from "react";
import type { IncidentRow } from "@/app/v1-types";
import { fmtUtcHms } from "@/lib/format";
import { Badge, type BadgeTone } from "@/ui/Badge";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Mono } from "@/ui/Mono";

export interface OpsTimelineProps {
  nowSec: number;
  jobsSection?: Section<Job[]>;
  backupsSection?: Section<BackupsInfo>;
  incidents: IncidentRow[];
  onRunFullCheck: (kind: ActionKind, target: string) => void;
}

interface TimelineEntry {
  id: string;
  ts: number;
  title: string;
  kind: "job" | "backup" | "incident";
  tone: BadgeTone;
  detail: string;
}

function utcDayKey(epochSec: number): string {
  const d = new Date(epochSec * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function OpsTimeline({ nowSec, jobsSection, backupsSection, incidents, onRunFullCheck }: OpsTimelineProps) {
  const refDate = useMemo(() => new Date(nowSec * 1000), [nowSec]);
  const year = refDate.getUTCFullYear();
  const month = refDate.getUTCMonth();
  const todayDay = refDate.getUTCDate();
  const monthLabel = refDate.toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

  const markedDays = useMemo(() => {
    const days = new Set<string>();
    for (const inc of incidents) {
      days.add(utcDayKey(inc.opened_at));
    }
    for (const job of jobsSection?.data ?? []) {
      if (job.lastRunAt && job.lastExit !== null && job.lastExit !== 0) {
        days.add(utcDayKey(job.lastRunAt));
      }
    }
    return days;
  }, [incidents, jobsSection]);

  const calendarCells = useMemo(() => {
    const firstWeekday = new Date(Date.UTC(year, month, 1)).getUTCDay();
    const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const cells: Array<{ day: number | null; key: string; hasAlert: boolean }> = [];
    for (let i = 0; i < firstWeekday; i += 1) {
      cells.push({ day: null, key: `pad-${i}`, hasAlert: false });
    }
    for (let d = 1; d <= daysInMonth; d += 1) {
      const mStr = String(month + 1).padStart(2, "0");
      const dStr = String(d).padStart(2, "0");
      const iso = `${year}-${mStr}-${dStr}`;
      cells.push({ day: d, key: iso, hasAlert: markedDays.has(iso) });
    }
    return cells;
  }, [markedDays, month, year]);

  const entries = useMemo<TimelineEntry[]>(() => {
    const out: TimelineEntry[] = [];
    for (const job of jobsSection?.data ?? []) {
      if (job.lastRunAt) {
        const failed = job.lastExit !== null && job.lastExit !== 0;
        out.push({
          id: `job:${job.id}`,
          ts: job.lastRunAt,
          title: job.name,
          kind: "job",
          tone: failed ? "error" : "success",
          detail: job.lastExit !== null ? `Exit ${job.lastExit}` : job.kind,
        });
      }
    }
    for (const snap of backupsSection?.data?.restic ?? []) {
      out.push({
        id: `snap:${snap.id}`,
        ts: snap.time,
        title: `Restic snapshot ${snap.id.slice(0, 8)}`,
        kind: "backup",
        tone: "info",
        detail: snap.durationSec !== null ? `${snap.durationSec}s` : "completed",
      });
    }
    for (const inc of incidents) {
      out.push({
        id: `inc:${inc.id}`,
        ts: inc.opened_at,
        title: inc.title,
        kind: "incident",
        tone: inc.status === "open" ? "error" : "neutral",
        detail: `${inc.source} · ${inc.status}`,
      });
    }
    return out.sort((a, b) => b.ts - a.ts).slice(0, 8);
  }, [backupsSection, incidents, jobsSection]);

  return (
    <div className="space-y-gutter-xl">
      <Card
        title="UTC Calendar"
        actions={
          <span className="inline-flex items-center gap-1.5 text-label-sm text-on-surface-variant">
            <Calendar className="h-4 w-4" aria-hidden="true" />
            {monthLabel}
          </span>
        }
      >
        <div className="grid grid-cols-7 gap-1 text-center text-label-sm text-on-surface-variant">
          {["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((wd) => (
            <span key={wd} className="py-1">
              {wd}
            </span>
          ))}
        </div>
        <div className="mt-1 grid grid-cols-7 gap-1 text-center">
          {calendarCells.map((cell) =>
            cell.day === null ? (
              <span key={cell.key} className="h-8" />
            ) : (
              <div
                key={cell.key}
                className={[
                  "num relative flex h-8 flex-col items-center justify-center rounded-sm text-mono-sm",
                  cell.day === todayDay ? "bg-primary text-on-primary" : "text-on-surface",
                ].join(" ")}
              >
                <span>{cell.day}</span>
                {cell.hasAlert ? (
                  <span
                    role="img"
                    aria-label={`Alert recorded on ${cell.key}`}
                    className="absolute bottom-0.5 h-1.5 w-1.5 rounded-full bg-error"
                  />
                ) : null}
              </div>
            ),
          )}
        </div>
      </Card>

      <Card title="Ops & maintenance log">
        {entries.length > 0 ? (
          <ul className="divide-y divide-outline-variant">
            {entries.map((entry) => (
              <li key={entry.id} className="flex items-start justify-between gap-gutter-sm py-2.5 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <p className="truncate text-body-md font-medium text-on-surface">{entry.title}</p>
                  <p className="text-body-sm text-on-surface-variant">{entry.detail}</p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <Badge tone={entry.tone}>{entry.kind}</Badge>
                  <Mono size="sm" className="text-on-surface-variant">
                    {fmtUtcHms(entry.ts)}
                  </Mono>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-body-md text-on-surface-variant">No recent maintenance events recorded.</p>
        )}

        <div className="mt-gutter-lg pt-gutter-md border-t border-outline-variant">
          <Button
            variant="primary"
            icon={Play}
            className="w-full"
            onClick={() => onRunFullCheck("job.run", "health-check-all")}
          >
            Run full DB & backup check
          </Button>
        </div>
      </Card>
    </div>
  );
}
