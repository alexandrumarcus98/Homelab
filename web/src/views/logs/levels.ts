import type { LogLine, LogVolumeBucket } from "@contract";
import type { BadgeTone } from "@/ui/Badge";

export type LogLevel = LogLine["level"];

/** Severity order, most severe first. Also the chart stack order from the baseline up. */
export const LOG_LEVELS: readonly LogLevel[] = ["error", "warn", "info", "debug"];

export const LOG_LEVEL_LABEL: Record<LogLevel, string> = {
  error: "Error",
  warn: "Warn",
  info: "Info",
  debug: "Debug",
};

/** CSS colour for chart marks; values flip with the theme in tokens.css. */
export const LOG_LEVEL_CHART_COLOR: Record<LogLevel, string> = {
  error: "var(--ops-chart-error)",
  warn: "var(--ops-chart-warn)",
  info: "var(--ops-chart-info)",
  debug: "var(--ops-chart-debug)",
};

/** Swatch classes for legend and tooltip, matching LOG_LEVEL_CHART_COLOR. */
export const LOG_LEVEL_SWATCH: Record<LogLevel, string> = {
  error: "bg-(--ops-chart-error)",
  warn: "bg-(--ops-chart-warn)",
  info: "bg-(--ops-chart-info)",
  debug: "bg-(--ops-chart-debug)",
};

const SEVERITY_RANK: Record<LogLevel, number> = { error: 3, warn: 2, info: 1, debug: 0 };

export function severityRank(level: LogLevel): number {
  return SEVERITY_RANK[level];
}

export function logLevelTone(level: LogLevel): BadgeTone {
  if (level === "error") return "error";
  if (level === "warn") return "warning";
  if (level === "info") return "info";
  return "neutral";
}

export function bucketTotal(bucket: LogVolumeBucket): number {
  return bucket.error + bucket.warn + bucket.info + bucket.debug;
}

export function levelTotals(buckets: readonly LogVolumeBucket[]): Record<LogLevel, number> {
  const totals: Record<LogLevel, number> = { error: 0, warn: 0, info: 0, debug: 0 };
  for (const b of buckets) {
    for (const level of LOG_LEVELS) totals[level] += b[level];
  }
  return totals;
}

function hm(epochSec: number): string {
  const d = new Date(epochSec * 1000);
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}

/** "14:05–14:10 UTC" for a [since, until) window. */
export function fmtWindowUtc(since: number, until: number): string {
  return `${hm(since)}–${hm(until)} UTC`;
}
