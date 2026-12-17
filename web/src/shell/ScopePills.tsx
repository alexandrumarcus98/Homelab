import type { Scope } from "@contract";
import { useScopes } from "@/lib/scope";

export interface ScopePillsProps {
  scopes: Scope[];
}

export function ScopePills({ scopes }: ScopePillsProps) {
  const { selected, toggle, clear } = useScopes();
  const isAll = selected.length === 0;

  return (
    <fieldset aria-label="Scope filters" className="m-0 flex flex-wrap items-center gap-gutter-sm border-0 p-0">
      <button
        type="button"
        aria-pressed={isAll}
        onClick={clear}
        className={[
          "rounded-full px-3.5 py-1.5 text-label-lg transition-colors duration-(--dur-state-change)",
          "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary cursor-pointer",
          isAll
            ? "bg-primary text-on-primary"
            : "border border-outline-variant bg-surface-container text-on-surface-variant hover:bg-surface-high",
        ].join(" ")}
      >
        All
      </button>
      {scopes.map((scope) => {
        const active = selected.includes(scope.id);
        return (
          <button
            key={scope.id}
            type="button"
            aria-pressed={active}
            onClick={() => toggle(scope.id)}
            className={[
              "rounded-full px-3.5 py-1.5 text-label-lg transition-colors duration-(--dur-state-change)",
              "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary cursor-pointer",
              active
                ? "bg-primary text-on-primary"
                : "border border-outline-variant bg-surface-container text-on-surface-variant hover:bg-surface-high",
            ].join(" ")}
          >
            {scope.label}
          </button>
        );
      })}
    </fieldset>
  );
}
