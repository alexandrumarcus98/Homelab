import type { Section } from "@contract";
import type { ReactNode } from "react";
import { fmtAgeMin } from "@/lib/format";
import { Card } from "./Card";

export interface SectionStateProps<T> {
  section: Section<T> | undefined;
  isLoading: boolean;
  error: unknown;
  title?: string;
  bare?: boolean;
  children: (data: T) => ReactNode;
}

function formatReason(section: Section<unknown> | undefined): string {
  if (!section || section.reason === "no_agent") {
    return "The ops agent hasn't sent this yet.";
  }
  if (section.reason === "disabled") {
    return "Turned off in config.";
  }
  if (section.reason === "stale") {
    if (section.updatedAt) {
      const ageMin = Math.max(0, (Date.now() / 1000 - section.updatedAt) / 60);
      return `Last report ${fmtAgeMin(ageMin)}.`;
    }
    return "Last report is stale.";
  }
  return "No telemetry available.";
}

export function SectionState<T>({ section, isLoading, error, title, bare = false, children }: SectionStateProps<T>) {
  if (isLoading) {
    const skeleton = (
      <div role="status" aria-busy="true" aria-label="Loading section" className="space-y-3 animate-pulse">
        <div className="h-4 w-1/3 rounded-sm bg-surface-high/60" />
        <div className="h-12 w-full rounded-base bg-surface-container/60" />
      </div>
    );
    return bare ? skeleton : <Card title={title}>{skeleton}</Card>;
  }

  if (error) {
    const message = error instanceof Error ? error.message : "Unable to load section data.";
    const errEl = (
      <div role="alert" className="rounded-md bg-error-container px-4 py-3 text-body-md text-on-error-container">
        {message}
      </div>
    );
    return bare ? errEl : <Card title={title}>{errEl}</Card>;
  }

  if (!section?.available || section.data === null) {
    const emptyEl = (
      <div className="flex flex-col gap-1 py-1">
        <p className={bare ? "text-title-md" : "text-title-md text-on-surface"}>Not reported yet</p>
        <p className={bare ? "text-body-sm opacity-80" : "text-body-md text-on-surface-variant"}>
          {formatReason(section)}
        </p>
      </div>
    );
    return bare ? emptyEl : <Card title={title}>{emptyEl}</Card>;
  }

  return <>{children(section.data)}</>;
}
