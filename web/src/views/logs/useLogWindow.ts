import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useCallback, useMemo } from "react";
import type { LogWindow } from "./LogVolumeChart";

/** Longest window the URL may ask for: one 24h-range bucket. */
export const MAX_LOG_WINDOW_SEC = 900;

export function parseLogWindow(since: unknown, until: unknown): LogWindow | null {
  if (typeof since !== "number" || typeof until !== "number") return null;
  if (!Number.isInteger(since) || !Number.isInteger(until)) return null;
  if (until <= since || until - since > MAX_LOG_WINDOW_SEC) return null;
  return { since, until };
}

/** The Live Logs time window, kept in the URL as ?since=&until= so it can be linked and survives reloads. */
export function useLogWindow(): {
  window: LogWindow | null;
  setWindow: (next: LogWindow | null) => void;
} {
  const raw = useRouterState({
    select: (s) => {
      const search = s.location.search as Record<string, unknown>;
      return `${String(search.since ?? "")}:${String(search.until ?? "")}`;
    },
  });
  const navigate = useNavigate();

  const window = useMemo(() => {
    const [since, until] = raw.split(":");
    return parseLogWindow(since ? Number(since) : undefined, until ? Number(until) : undefined);
  }, [raw]);

  const setWindow = useCallback(
    (next: LogWindow | null) => {
      void navigate({
        to: ".",
        search: (prev: Record<string, unknown>) => {
          const updated = { ...prev };
          if (next) {
            updated.since = next.since;
            updated.until = next.until;
          } else {
            delete updated.since;
            delete updated.until;
          }
          return updated;
        },
      });
    },
    [navigate],
  );

  return { window, setWindow };
}
