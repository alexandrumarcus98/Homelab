import type { Health } from "@contract";

export interface StatusDotProps {
  health: Health;
  className?: string;
}

const HEALTH_CLASSES: Record<Health, string> = {
  ok: "bg-success",
  warn: "bg-warning",
  fail: "bg-error",
  unknown: "bg-outline",
};

export function StatusDot({ health, className = "" }: StatusDotProps) {
  return (
    <span
      role="img"
      aria-label={health}
      className={["inline-block h-2.5 w-2.5 shrink-0 rounded-full", HEALTH_CLASSES[health], className]
        .filter(Boolean)
        .join(" ")}
    />
  );
}
