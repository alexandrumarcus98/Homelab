import type { ActionKind, NodeSummary } from "@contract";
import { Terminal } from "lucide-react";
import { POLL_MS, useGetLogsQuery, useGetNodeQuery, usePollInterval } from "@/app/opsApi";
import { fmtTime, fmtUtcHms } from "@/lib/format";
import { Badge } from "@/ui/Badge";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Meter, type MeterTone } from "@/ui/Meter";
import { Mono } from "@/ui/Mono";
import { StatusDot } from "@/ui/StatusDot";

export interface NodeInspectorProps {
  node: NodeSummary;
  onAction: (kind: ActionKind, target: string) => void;
}

function meterTone(key: string, value: number, max: number): MeterTone {
  const ratio = max > 0 ? value / max : 0;
  if (key === "tls_days") {
    if (value <= 14) return "error";
    if (value <= 30) return "warning";
    return "success";
  }
  if (ratio >= 0.9) return "error";
  if (ratio >= 0.75) return "warning";
  return "success";
}

export function NodeInspector({ node, onAction }: NodeInspectorProps) {
  const pollMs = usePollInterval(POLL_MS.node);
  const { data: detail, isLoading } = useGetNodeQuery(node.id, { pollingInterval: pollMs });
  const primaryScope = node.scopes[0];
  const { data: logsData } = useGetLogsQuery(primaryScope ? { scope: primaryScope, limit: 2 } : { limit: 2 });

  const meters = detail?.meters ?? [];
  const facts = detail?.facts ?? [];
  const actions = detail?.actions ?? [];
  const recentLogs = (logsData?.lines ?? []).slice(-2);

  return (
    <Card
      title={node.label}
      actions={
        <span className="inline-flex items-center gap-2">
          <StatusDot health={node.health} />
          <Badge
            tone={
              node.health === "ok"
                ? "success"
                : node.health === "warn"
                  ? "warning"
                  : node.health === "fail"
                    ? "error"
                    : "neutral"
            }
          >
            {node.kind}
          </Badge>
        </span>
      }
    >
      <div className="space-y-gutter-lg">
        <div className="flex flex-wrap items-center justify-between gap-2 text-body-sm text-on-surface-variant">
          <span>{node.detail}</span>
          <Mono size="sm">{node.latencyMs !== null ? `${node.latencyMs} ms` : "—"}</Mono>
        </div>

        {isLoading ? (
          <div className="space-y-2 animate-pulse" role="status" aria-busy="true">
            <div className="h-3 w-1/2 rounded-sm bg-surface-high" />
            <div className="h-8 w-full rounded-sm bg-surface-container" />
          </div>
        ) : null}

        {meters.length > 0 ? (
          <div className="space-y-gutter-md">
            <h3 className="text-label-lg text-on-surface">Telemetry</h3>
            {meters.map((m) => (
              <div key={m.key} className="space-y-1">
                <div className="flex items-center justify-between text-body-sm">
                  <span className="text-on-surface-variant">{m.label}</span>
                  <Mono size="sm">
                    {m.value}
                    {m.unit}
                  </Mono>
                </div>
                <Meter value={m.value} max={m.max} label={m.label} tone={meterTone(m.key, m.value, m.max)} />
              </div>
            ))}
          </div>
        ) : null}

        {facts.length > 0 ? (
          <dl className="grid grid-cols-2 gap-gutter-sm rounded-md bg-surface-low p-gutter-md">
            {facts.map((fact) => (
              <div key={fact.label}>
                <dt className="text-label-sm text-on-surface-variant">{fact.label}</dt>
                <dd className="num text-mono-sm text-on-surface">{fact.value}</dd>
              </div>
            ))}
            <div>
              <dt className="text-label-sm text-on-surface-variant">Last seen</dt>
              <dd className="num text-mono-sm text-on-surface">{fmtTime(node.lastSeenAt)}</dd>
            </div>
          </dl>
        ) : null}

        <div className="space-y-gutter-sm">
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
            <p className="text-body-sm text-on-surface-variant">No recent log lines reported for this scope.</p>
          )}
        </div>

        {actions.length > 0 ? (
          <div className="flex flex-wrap gap-gutter-sm pt-1">
            {actions.map((act) => (
              <Button
                key={`${act.kind}:${act.target}`}
                variant="secondary"
                onClick={() => onAction(act.kind, act.target)}
              >
                {act.label}
              </Button>
            ))}
          </div>
        ) : null}
      </div>
    </Card>
  );
}
