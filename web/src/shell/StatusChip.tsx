import type { Health } from "@contract";
import { StatusDot } from "@/ui/StatusDot";

export interface StatusChipProps {
  up: number;
  total: number;
  suffix?: string;
  compact?: boolean;
}

export function computeClusterHealth(up: number, total: number): Health {
  if (total <= 0) return "unknown";
  if (up <= total / 2) return "fail";
  if (up < total) return "warn";
  return "ok";
}

export function StatusChip({ up, total, suffix, compact = false }: StatusChipProps) {
  const health = computeClusterHealth(up, total);
  const label = suffix ? `${up}/${total} ${suffix}` : `${up}/${total}`;

  return (
    <div
      className={[
        "inline-flex items-center gap-2 rounded-full bg-primary-container px-2.5 py-1 text-on-rail",
        compact ? "justify-center px-1.5" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <StatusDot health={health} />
      <span className="num text-mono-sm">{label}</span>
    </div>
  );
}
