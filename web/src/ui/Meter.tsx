export type MeterTone = "neutral" | "success" | "warning" | "error";

export interface MeterProps {
  value: number;
  max: number;
  tone?: MeterTone;
  label?: string;
  className?: string;
}

const FILL_CLASSES: Record<MeterTone, string> = {
  neutral: "bg-primary",
  success: "bg-success",
  warning: "bg-warning",
  error: "bg-error",
};

export function Meter({ value, max, tone = "neutral", label, className = "" }: MeterProps) {
  const safeMax = Number.isFinite(max) && max > 0 ? max : 100;
  const clamped = Number.isFinite(value) ? Math.min(safeMax, Math.max(0, value)) : 0;
  const pct = (clamped / safeMax) * 100;

  return (
    // biome-ignore lint/a11y/useSemanticElements: custom-styled meter bar requires consistent cross-browser track/fill rendering
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={safeMax}
      aria-valuenow={clamped}
      className={["h-2 w-full overflow-hidden rounded-full bg-surface-high", className].filter(Boolean).join(" ")}
    >
      <div
        className={["h-full rounded-full transition-[width] duration-(--dur-state-change)", FILL_CLASSES[tone]].join(
          " ",
        )}
        style={{ width: `${pct.toFixed(1)}%` }}
      />
    </div>
  );
}
