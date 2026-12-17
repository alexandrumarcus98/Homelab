import type { Job } from "@contract";
import { Play } from "lucide-react";
import { useMemo } from "react";
import { POLL_MS, useGetJobsQuery, usePollInterval } from "@/app/opsApi";
import { useAction } from "@/app/useAction";
import { fmtCronHuman, fmtTime } from "@/lib/format";
import { PageHeader } from "@/shell/PageHeader";
import { Badge, type BadgeTone } from "@/ui/Badge";
import { BentoCard } from "@/ui/BentoCard";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { MasterDetail } from "@/ui/MasterDetail";
import { SectionState } from "@/ui/SectionState";

const MAX_STDOUT_CHARS = 2048;

function jobBadge(job: Job, nowSec: number): { label: string; tone: BadgeTone } {
  if (job.lastExit !== null && job.lastExit !== 0) {
    return { label: `Exit ${job.lastExit}`, tone: "error" };
  }
  if (job.nextRunAt !== null && job.nextRunAt < nowSec) {
    return { label: "Due", tone: "warning" };
  }
  if (job.lastExit === 0) {
    return { label: "Exit 0", tone: "success" };
  }
  return { label: "Queued", tone: "info" };
}

export function JobsView() {
  const pollMs = usePollInterval(POLL_MS.jobs);
  const { data: section, isLoading, error } = useGetJobsQuery(undefined, { pollingInterval: pollMs });
  const action = useAction();

  const nowSec = Math.floor(Date.now() / 1000);
  const jobs = section?.data ?? [];

  const stats = useMemo(() => {
    const recent = jobs.filter((j) => j.lastRunAt !== null && j.lastRunAt >= nowSec - 86_400);
    const ok24h = recent.filter((j) => j.lastExit === 0).length;
    const futureRuns = jobs
      .map((j) => j.nextRunAt)
      .filter((t): t is number => t !== null && t >= nowSec)
      .sort((a, b) => a - b);
    const nextAt = futureRuns[0] ?? null;
    const dueCount = jobs.filter(
      (j) => (j.lastExit !== null && j.lastExit !== 0) || (j.nextRunAt !== null && j.nextRunAt < nowSec),
    ).length;

    return { ok24h, total24h: recent.length, nextAt, dueCount };
  }, [jobs, nowSec]);

  return (
    <div className="space-y-gutter-xl">
      <PageHeader
        title="Jobs & Cron"
        description="Scheduled cron tasks, systemd timers, and Healthchecks.io monitors."
      />

      <SectionState section={section} isLoading={isLoading} error={error} title="Scheduled jobs">
        {(jobList) => (
          <div className="space-y-gutter-xl">
            <div className="grid grid-cols-1 gap-gutter-xl md:grid-cols-3">
              <BentoCard tone="amber" title="Last 24h runs">
                <p className="num text-display-lg">
                  {stats.ok24h} / {stats.total24h} OK
                </p>
              </BentoCard>

              <BentoCard tone="lilac" title="Next scheduled">
                <p className="num text-headline-lg">{fmtTime(stats.nextAt)}</p>
                <p className="text-body-sm opacity-80">earliest upcoming trigger</p>
              </BentoCard>

              <BentoCard tone="olive" title="Manual trigger">
                <p className="num text-display-lg">{stats.dueCount} due</p>
                <p className="text-body-sm opacity-80">failed or overdue jobs</p>
              </BentoCard>
            </div>

            <MasterDetail
              items={jobList}
              getId={(j) => j.id}
              label="Jobs and cron schedules"
              emptyText="No scheduled jobs reported."
              renderRow={(job) => {
                const badge = jobBadge(job, nowSec);
                const durText = job.lastDurationSec !== null ? `${job.lastDurationSec}s` : "—";
                return (
                  <div className="flex items-center justify-between gap-gutter-md">
                    <div className="min-w-0">
                      <p className="truncate text-title-md text-on-surface">{job.name}</p>
                      <p className="num truncate text-mono-sm text-on-surface-variant">
                        {job.nodeId} · {job.schedule} · {durText}
                      </p>
                    </div>
                    <Badge tone={badge.tone}>{badge.label}</Badge>
                  </div>
                );
              }}
              renderDetail={(job) => {
                const badge = jobBadge(job, nowSec);
                const humanSchedule = fmtCronHuman(job.schedule);
                const stdout = job.lastOutput ? job.lastOutput.slice(0, MAX_STDOUT_CHARS) : null;
                return (
                  <Card title={job.name} actions={<Badge tone={badge.tone}>{badge.label}</Badge>}>
                    <div className="space-y-gutter-lg">
                      <dl className="grid grid-cols-2 gap-gutter-md rounded-md bg-surface-low p-gutter-md">
                        <div>
                          <dt className="text-label-sm text-on-surface-variant">Schedule</dt>
                          <dd className="num text-mono-sm text-on-surface">{job.schedule}</dd>
                          {humanSchedule !== job.schedule ? (
                            <dd className="text-body-sm text-on-surface-variant">{humanSchedule}</dd>
                          ) : null}
                        </div>
                        <div>
                          <dt className="text-label-sm text-on-surface-variant">Host / Kind</dt>
                          <dd className="num text-mono-sm text-on-surface">
                            {job.nodeId} · {job.kind}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-label-sm text-on-surface-variant">Last run</dt>
                          <dd className="num text-mono-sm text-on-surface">{fmtTime(job.lastRunAt)}</dd>
                        </div>
                        <div>
                          <dt className="text-label-sm text-on-surface-variant">Next run</dt>
                          <dd className="num text-mono-sm text-on-surface">{fmtTime(job.nextRunAt)}</dd>
                        </div>
                      </dl>

                      <div className="space-y-1.5">
                        <h3 className="text-label-lg text-on-surface">Last output</h3>
                        {stdout ? (
                          <pre className="num max-h-48 overflow-auto rounded-md border border-outline-variant bg-surface-high p-gutter-md text-mono-sm text-on-surface whitespace-pre-wrap">
                            {stdout}
                          </pre>
                        ) : (
                          <p className="text-body-sm text-on-surface-variant">No stdout captured.</p>
                        )}
                      </div>

                      {job.runnable ? (
                        <div className="pt-1">
                          <Button variant="primary" icon={Play} onClick={() => action.start("job.run", job.id)}>
                            Run job now
                          </Button>
                        </div>
                      ) : (
                        <p className="text-body-sm text-on-surface-variant">Read-only monitor ({job.kind}).</p>
                      )}
                    </div>
                  </Card>
                );
              }}
            />
          </div>
        )}
      </SectionState>

      {action.dialog}
    </div>
  );
}

export default JobsView;
