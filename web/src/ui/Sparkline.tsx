export interface SparklineProps {
  points: number[];
  height?: number;
  className?: string;
}

export function Sparkline({ points, height = 36, className = "" }: SparklineProps) {
  const valid = points.filter((n) => Number.isFinite(n));
  if (valid.length < 2) {
    return <span className="text-body-sm opacity-70">Collecting samples…</span>;
  }

  const width = 240;
  const min = Math.min(...valid);
  const max = Math.max(...valid);
  const span = max - min || 1;

  const polylinePoints = valid
    .map((v, i) => {
      const x = (i / (valid.length - 1)) * width;
      const y = height - 4 - ((v - min) / span) * (height - 8);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      aria-hidden="true"
      className={["w-full overflow-visible", className].filter(Boolean).join(" ")}
      style={{ height }}
    >
      <polyline
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={polylinePoints}
      />
    </svg>
  );
}
