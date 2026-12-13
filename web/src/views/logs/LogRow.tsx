import type { LogLine } from "@contract";
import { fmtUtcHms } from "@/lib/format";
import { Badge, type BadgeTone } from "@/ui/Badge";
import { Mono } from "@/ui/Mono";

export function logLevelTone(level: LogLine["level"]): BadgeTone {
  if (level === "error") return "error";
  if (level === "warn") return "warning";
  if (level === "info") return "info";
  return "neutral";
}

export interface LogRowProps {
  line: LogLine;
  selected: boolean;
  onSelect: (line: LogLine) => void;
}

export function LogRow({ line, selected, onSelect }: LogRowProps) {
  return (
    <button
      type="button"
      onClick={() => onSelect(line)}
      aria-pressed={selected}
      className={[
        "flex w-full items-center gap-gutter-sm px-gutter-md py-1.5 text-left transition-colors duration-(--dur-state-change) cursor-pointer",
        "focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary",
        selected ? "bg-surface-container" : "hover:bg-surface-low",
      ].join(" ")}
    >
      <Mono size="sm" className="w-16 shrink-0 text-on-surface-variant">
        {fmtUtcHms(line.ts)}
      </Mono>
      <Badge tone={logLevelTone(line.level)} className="w-14 justify-center uppercase">
        {line.level}
      </Badge>
      <Mono size="sm" className="w-20 shrink-0 truncate text-on-surface-variant">
        {line.scope}
      </Mono>
      <span className="num min-w-0 flex-1 truncate text-mono-sm text-on-surface">{line.msg}</span>
    </button>
  );
}
