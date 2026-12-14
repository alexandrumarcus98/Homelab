import type { LogVolume, LogVolumeBucket, LogVolumeRange } from "@contract";
import { Bar, BarChart, CartesianGrid, ReferenceArea, Tooltip, type TooltipContentProps, XAxis, YAxis } from "recharts";
import { Card } from "@/ui/Card";
import { Mono } from "@/ui/Mono";
import {
  bucketTotal,
  fmtWindowUtc,
  LOG_LEVEL_CHART_COLOR,
  LOG_LEVEL_LABEL,
  LOG_LEVEL_SWATCH,
  LOG_LEVELS,
  levelTotals,
} from "./levels";

export const LOG_VOLUME_RANGES: readonly LogVolumeRange[] = ["1h", "6h", "24h"];

export interface LogWindow {
  since: number;
  until: number;
}

export interface LogVolumeChartProps {
  volume: LogVolume | undefined;
  isLoading: boolean;
  isError: boolean;
  range: LogVolumeRange;
  onRangeChange: (range: LogVolumeRange) => void;
  selected: LogWindow | null;
  onSelect: (window: LogWindow) => void;
}

function tickLabel(t: number): string {
  const d = new Date(t * 1000);
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}

function VolumeTooltip({ active, payload, bucketSec }: TooltipContentProps & { bucketSec: number }) {
  const bucket = payload?.[0]?.payload as LogVolumeBucket | undefined;
  if (!active || !bucket) return null;
  return (
    <div className="min-w-44 rounded-md border border-outline-variant bg-surface-lowest px-gutter-md py-gutter-sm text-body-sm text-on-surface">
      <p className="mb-1 font-semibold">{fmtWindowUtc(bucket.t, bucket.t + bucketSec)}</p>
      <ul className="space-y-0.5">
        {LOG_LEVELS.map((level) => (
          <li key={level} className="flex items-center justify-between gap-gutter-md">
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className={`h-2.5 w-2.5 rounded-sm ${LOG_LEVEL_SWATCH[level]}`} />
              {LOG_LEVEL_LABEL[level]}
            </span>
            <Mono size="sm">{bucket[level]}</Mono>
          </li>
        ))}
      </ul>
      <p className="mt-1 border-t border-outline-variant pt-1 text-on-surface-variant">
        {bucketTotal(bucket) > 0 ? "Click to open these lines" : "No lines"}
      </p>
    </div>
  );
}

export function LogVolumeChart({
  volume,
  isLoading,
  isError,
  range,
  onRangeChange,
  selected,
  onSelect,
}: LogVolumeChartProps) {
  const buckets = volume?.buckets ?? [];
  const bucketSec = volume?.bucketSec ?? 60;
  const totals = levelTotals(buckets);
  const grandTotal = LOG_LEVELS.reduce((sum, l) => sum + totals[l], 0);
  const selectedBuckets = selected
    ? buckets.filter((b) => b.t + bucketSec > selected.since && b.t < selected.until)
    : [];
  const selectedRange =
    selectedBuckets.length > 0 ? { x1: selectedBuckets[0].t, x2: selectedBuckets[selectedBuckets.length - 1].t } : null;

  const summary = `Log volume over the last ${range}: ${LOG_LEVELS.map(
    (l) => `${totals[l]} ${LOG_LEVEL_LABEL[l].toLowerCase()}`,
  ).join(", ")}.`;

  return (
    <Card
      title="Log volume"
      actions={
        <fieldset aria-label="Volume time range" className="m-0 flex items-center gap-1 border-0 p-0">
          {LOG_VOLUME_RANGES.map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={range === r}
              onClick={() => onRangeChange(r)}
              className={[
                "rounded-full px-3 py-1 text-label-sm cursor-pointer transition-colors duration-(--dur-state-change)",
                "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
                range === r
                  ? "bg-primary text-on-primary"
                  : "border border-outline-variant bg-surface-low text-on-surface-variant hover:bg-surface-container",
              ].join(" ")}
            >
              {r}
            </button>
          ))}
        </fieldset>
      }
    >
      <ul aria-label="Totals by level" className="mb-gutter-md flex flex-wrap gap-x-gutter-lg gap-y-1 text-body-sm">
        {LOG_LEVELS.map((level) => (
          <li key={level} className="inline-flex items-center gap-1.5 text-on-surface-variant">
            <span aria-hidden="true" className={`h-2.5 w-2.5 rounded-sm ${LOG_LEVEL_SWATCH[level]}`} />
            <span>{LOG_LEVEL_LABEL[level]}</span>
            <Mono size="sm" className="text-on-surface">
              {totals[level]}
            </Mono>
          </li>
        ))}
      </ul>

      {isError ? (
        <p className="py-6 text-body-md text-on-surface-variant">Log volume is unavailable right now.</p>
      ) : isLoading && !volume ? (
        <div role="status" aria-busy="true" className="h-48 animate-pulse rounded-md bg-surface-container" />
      ) : grandTotal === 0 ? (
        <p className="py-6 text-body-md text-on-surface-variant">No log lines in the last {range}.</p>
      ) : (
        <figure className="m-0">
          <figcaption className="sr-only">{summary}</figcaption>
          <BarChart
            responsive
            data={buckets}
            barCategoryGap={1}
            margin={{ top: 4, right: 4, bottom: 0, left: 0 }}
            style={{ width: "100%", height: 192, cursor: "pointer" }}
            onClick={(state) => {
              const index = Number(state.activeTooltipIndex);
              const bucket = Number.isInteger(index) ? buckets[index] : undefined;
              if (bucket && bucketTotal(bucket) > 0) {
                onSelect({ since: bucket.t, until: bucket.t + bucketSec });
              }
            }}
          >
            <CartesianGrid vertical={false} stroke="var(--ops-chart-grid)" />
            <XAxis
              dataKey="t"
              tickFormatter={tickLabel}
              minTickGap={24}
              tickLine={false}
              stroke="var(--ops-chart-axis)"
              tick={{ fill: "var(--color-on-surface-variant)", fontSize: 11 }}
            />
            <YAxis
              allowDecimals={false}
              width={36}
              tickLine={false}
              axisLine={false}
              tick={{ fill: "var(--color-on-surface-variant)", fontSize: 11 }}
            />
            <Tooltip
              cursor={{ fill: "var(--color-surface-container)" }}
              isAnimationActive={false}
              content={(props) => <VolumeTooltip {...props} bucketSec={bucketSec} />}
            />
            {selectedRange ? (
              <ReferenceArea
                x1={selectedRange.x1}
                x2={selectedRange.x2}
                fill="var(--color-primary)"
                fillOpacity={0.12}
                stroke="var(--color-primary)"
                strokeOpacity={0.6}
                ifOverflow="extendDomain"
              />
            ) : null}
            {LOG_LEVELS.map((level) => (
              <Bar
                key={level}
                dataKey={level}
                name={LOG_LEVEL_LABEL[level]}
                stackId="volume"
                fill={LOG_LEVEL_CHART_COLOR[level]}
                stroke="var(--color-surface-lowest)"
                strokeWidth={1}
                isAnimationActive={false}
              />
            ))}
          </BarChart>
        </figure>
      )}
    </Card>
  );
}
