import type { ActionKind, Unit } from "@contract";
import { Box, RotateCw, Server, Terminal } from "lucide-react";
import { useMemo } from "react";
import { POLL_MS, useGetContainersQuery, useGetLogsQuery, usePollInterval } from "@/app/opsApi";
import { useAction } from "@/app/useAction";
import { fmtBytes, fmtUptimeSec, fmtUtcHms } from "@/lib/format";
import { useScopes } from "@/lib/scope";
import { PageHeader } from "@/shell/PageHeader";
import { Badge, type BadgeTone } from "@/ui/Badge";
import { BentoCard } from "@/ui/BentoCard";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { MasterDetail } from "@/ui/MasterDetail";
import { Mono } from "@/ui/Mono";
import { SectionState } from "@/ui/SectionState";

function isAuxPaused(unit: Unit): boolean {
  return unit.aux && unit.state !== "running";
}

function unitBadge(unit: Unit): { label: string; tone: BadgeTone } {
  if (isAuxPaused(unit)) {
    return { label: "Paused (aux)", tone: "neutral" };
  }
  if (unit.state !== "running" || unit.health === "fail") {
    return { label: unit.state, tone: "error" };
  }
  if (unit.health === "warn") {
    return { label: "Warning", tone: "warning" };
  }
  if (unit.health === "ok") {
    return { label: "Running", tone: "success" };
  }
  return { label: unit.state, tone: "neutral" };
}

function isLoopbackBinding(binding: string): boolean {
  return binding.startsWith("127.0.0.1:") || binding.startsWith("localhost:") || binding.startsWith("[::1]:");
}

function UnitInspector({ unit, onAction }: { unit: Unit; onAction: (kind: ActionKind, target: string) => void }) {
  const { data: logsData } = useGetLogsQuery({ scope: unit.scope, limit: 5 });
  const badge = unitBadge(unit);
  const safeBindings = unit.bindings.filter(isLoopbackBinding);
  const recentLogs = (logsData?.lines ?? []).slice(-5);

  return (
    <Card title={unit.name} actions={<Badge tone={badge.tone}>{badge.label}</Badge>}>
      <div className="space-y-gutter-lg">
        <dl className="grid grid-cols-2 gap-gutter-md rounded-md bg-surface-low p-gutter-md">
          <div>
            <dt className="text-label-sm text-on-surface-variant">Host</dt>
            <dd className="num text-mono-sm text-on-surface">{unit.nodeId}</dd>
          </div>
          <div>
            <dt className="text-label-sm text-on-surface-variant">Runtime</dt>
            <dd className="num text-mono-sm text-on-surface">{unit.runtime}</dd>
          </div>
          <div>
            <dt className="text-label-sm text-on-surface-variant">Uptime</dt>
            <dd className="num text-mono-sm text-on-surface">{fmtUptimeSec(unit.uptimeSec)}</dd>
          </div>
          <div>
            <dt className="text-label-sm text-on-surface-variant">Restarts</dt>
            <dd className="num text-mono-sm text-on-surface">{unit.restarts ?? 0}</dd>
          </div>
          {unit.image ? (
            <div className="col-span-2">
              <dt className="text-label-sm text-on-surface-variant">Image</dt>
              <dd className="num break-all text-mono-sm text-on-surface">{unit.image}</dd>
            </div>
          ) : null}
        </dl>

        {safeBindings.length > 0 ? (
          <div className="space-y-1.5">
            <h3 className="text-label-lg text-on-surface">Loopback bindings</h3>
            <div className="flex flex-wrap gap-1.5">
              {safeBindings.map((b) => (
                <Badge key={b} tone="neutral">
                  <Mono size="sm">{b}</Mono>
                </Badge>
              ))}
            </div>
          </div>
        ) : null}

        <div className="space-y-1.5">
          <h3 className="flex items-center gap-1.5 text-label-lg text-on-surface">
            <Terminal className="h-4 w-4 text-on-surface-variant" aria-hidden="true" />
            <span>Recent logs</span>
          </h3>
          {recentLogs.length > 0 ? (
            <ul className="space-y-1.5 rounded-md border border-outline-variant bg-surface-high p-gutter-sm">
              {recentLogs.map((line) => (
                <li key={line.id} className="flex items-baseline gap-2 text-mono-sm">
                  <Mono size="sm" className="shrink-0 text-on-surface-variant">
                    {fmtUtcHms(line.ts)}
                  </Mono>
                  <span className="num truncate text-on-surface">{line.msg}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-body-sm text-on-surface-variant">No recent log lines for this scope.</p>
          )}
        </div>

        {unit.actions.length > 0 ? (
          <div className="flex flex-wrap gap-gutter-sm pt-1">
            {unit.actions.map((kind) => (
              <Button key={kind} variant="secondary" icon={RotateCw} onClick={() => onAction(kind, unit.name)}>
                {kind === "container.restart" ? "Restart container" : kind}
              </Button>
            ))}
          </div>
        ) : null}
      </div>
    </Card>
  );
}

export function ContainersView() {
  const pollMs = usePollInterval(POLL_MS.containers);
  const { data: section, isLoading, error } = useGetContainersQuery(undefined, { pollingInterval: pollMs });
  const { matches } = useScopes();
  const action = useAction();

  const allUnits = section?.data ?? [];
  const filteredUnits = useMemo(() => allUnits.filter((u) => matches([u.scope])), [allUnits, matches]);

  const runningCount = allUnits.filter((u) => u.state === "running").length;
  const attentionCount = allUnits.filter((u) => !isAuxPaused(u) && (u.health === "warn" || u.health === "fail")).length;
  const hostCount = new Set(allUnits.map((u) => u.nodeId)).size;

  return (
    <div className="space-y-gutter-xl">
      <PageHeader
        title="Containers & Services"
        description="Docker containers and systemd units across managed hosts."
      />

      <SectionState section={section} isLoading={isLoading} error={error} title="Containers & services">
        {() => (
          <div className="space-y-gutter-xl">
            <div className="grid grid-cols-1 gap-gutter-xl md:grid-cols-3">
              <BentoCard tone="amber" title="Running units">
                <p className="num text-display-lg">
                  {runningCount} / {allUnits.length} active
                </p>
              </BentoCard>
              <BentoCard tone="lilac" title="Attention">
                <p className="num text-display-lg">{attentionCount}</p>
                <p className="text-body-sm opacity-80">units warning (aux paused excluded)</p>
              </BentoCard>
              <BentoCard tone="olive" title="Host isolation">
                <p className="num text-display-lg">{hostCount}</p>
                <p className="text-body-sm opacity-80">distinct managed hosts</p>
              </BentoCard>
            </div>

            <MasterDetail
              items={filteredUnits}
              getId={(u) => u.id}
              label="Containers and services"
              emptyText="No units match the selected scope."
              renderRow={(unit) => {
                const badge = unitBadge(unit);
                const Icon = unit.runtime === "docker" ? Box : Server;
                const cpuText = unit.cpuPct !== null ? `${unit.cpuPct.toFixed(1)}%` : "—";
                const memText = unit.memBytes !== null ? fmtBytes(unit.memBytes) : "—";
                return (
                  <div className="flex items-center justify-between gap-gutter-md">
                    <div className="flex min-w-0 items-center gap-3">
                      <Icon className="h-4 w-4 shrink-0 text-on-surface-variant" aria-hidden="true" />
                      <div className="min-w-0">
                        <p className="truncate text-title-md text-on-surface">{unit.name}</p>
                        <p className="num truncate text-mono-sm text-on-surface-variant">
                          {unit.nodeId} · {unit.runtime} · CPU {cpuText} · {memText}
                        </p>
                      </div>
                    </div>
                    <Badge tone={badge.tone}>{badge.label}</Badge>
                  </div>
                );
              }}
              renderDetail={(unit) => <UnitInspector unit={unit} onAction={action.start} />}
            />
          </div>
        )}
      </SectionState>

      {action.dialog}
    </div>
  );
}

export default ContainersView;
