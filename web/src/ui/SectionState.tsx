import type { Section } from "@contract";
import type { ReactNode } from "react";
import { fmtAgeMin } from "@/lib/format";
import { Card } from "./Card";

export interface SectionStateProps<T> {
  section: Section<T> | undefined;
  isLoading: boolean;
  error: unknown;
  title?: string;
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

export function SectionState<T>({ section, isLoading, error, title, children }: SectionStateProps<T>) {
  if (isLoading) {
    return (
      <Card title={title} className="animate-pulse">
        <div role="status" aria-busy="true" aria-label="Loading section" className="space-y-3">
          <div className="h-4 w-1/3 rounded-sm bg-surface-high" />
          <div className="h-16 w-full rounded-base bg-surface-container" />
        </div>
      </Card>
    );
  }

  if (error) {
    const message = error instanceof Error ? error.message : "Unable to load section data.";
    return (
      <Card title={title}>
        <div role="alert" className="rounded-md bg-error-container px-4 py-3 text-body-md text-on-error-container">
          {message}
        </div>
      </Card>
    );
  }

  if (!section?.available || section.data === null) {
    return (
      <Card title={title}>
        <div className="flex flex-col gap-1 py-2">
          <p className="text-title-md text-on-surface">Not reported yet</p>
          <p className="text-body-md text-on-surface-variant">{formatReason(section)}</p>
        </div>
      </Card>
    );
  }

  return <>{children(section.data)}</>;
}
