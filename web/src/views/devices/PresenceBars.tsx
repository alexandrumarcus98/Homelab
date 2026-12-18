export interface PresenceBarsProps {
  hours: boolean[];
  className?: string;
}

/** 24 thin bars, oldest hour on the left. Online hours are tall and green, offline hours short and muted. */
export function PresenceBars({ hours, className = "" }: PresenceBarsProps) {
  const online = hours.filter(Boolean).length;
  return (
    <div
      role="img"
      aria-label={`Online ${online} of the last ${hours.length} hours`}
      className={["flex h-5 items-end gap-px", className].filter(Boolean).join(" ")}
    >
      {hours.map((on, i) => (
        <span
          key={i}
          className={["w-0.5 rounded-full sm:w-[3px]", on ? "h-full bg-success" : "h-1.5 bg-outline-variant"].join(" ")}
        />
      ))}
    </div>
  );
}
