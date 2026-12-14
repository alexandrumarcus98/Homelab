import type { LogLine } from "@contract";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export const MAX_LOG_BUFFER = 1000;
export const BACKOFF_MS = [1000, 2000, 5000, 15000] as const;

export interface UseLogStreamOptions {
  levels?: LogLine["level"][];
  scopes?: string[];
  q?: string;
  paused?: boolean;
}

export interface UseLogStreamResult {
  lines: LogLine[];
  allLines: LogLine[];
  connected: boolean;
  dropped: number;
  pendingCount: number;
  flushPending: () => void;
}

function buildStreamUrl(after: number, scopes: string[]): string {
  const params = new URLSearchParams();
  if (after > 0) {
    params.set("after", String(after));
  }
  if (scopes.length > 0) {
    params.set("scope", scopes.join(","));
  }
  const qs = params.toString();
  return qs ? `/api/v2/logs/stream?${qs}` : "/api/v2/logs/stream";
}

function parseLogLine(raw: string): LogLine | null {
  try {
    const parsed = JSON.parse(raw) as Partial<LogLine>;
    if (typeof parsed.id !== "number" || typeof parsed.msg !== "string") {
      return null;
    }
    return {
      id: parsed.id,
      ts: typeof parsed.ts === "number" ? parsed.ts : Math.floor(Date.now() / 1000),
      nodeId: typeof parsed.nodeId === "string" ? parsed.nodeId : "unknown",
      scope: typeof parsed.scope === "string" ? parsed.scope : "vps",
      unit: typeof parsed.unit === "string" ? parsed.unit : "",
      level:
        parsed.level === "debug" || parsed.level === "info" || parsed.level === "warn" || parsed.level === "error"
          ? parsed.level
          : "info",
      msg: parsed.msg,
    };
  } catch {
    return null;
  }
}

export function appendToRingBuffer(
  existing: LogLine[],
  incoming: LogLine[],
  maxLines = MAX_LOG_BUFFER,
): { next: LogLine[]; overflow: number } {
  if (incoming.length === 0) return { next: existing, overflow: 0 };
  const combined = [...existing, ...incoming];
  if (combined.length <= maxLines) {
    return { next: combined, overflow: 0 };
  }
  const overflow = combined.length - maxLines;
  return { next: combined.slice(overflow), overflow };
}

/** Client-side level and text filter shared by the live tail and the time-window view. */
export function filterLogLines(lines: LogLine[], levels: LogLine["level"][], q: string): LogLine[] {
  const query = q.trim().toLowerCase();
  if (levels.length === 0 && !query) return lines;
  return lines.filter((line) => {
    if (levels.length > 0 && !levels.includes(line.level)) {
      return false;
    }
    if (query) {
      const hay = `${line.msg} ${line.unit}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });
}

export function useLogStream({
  levels = [],
  scopes = [],
  q = "",
  paused = false,
}: UseLogStreamOptions = {}): UseLogStreamResult {
  const [buffer, setBuffer] = useState<LogLine[]>([]);
  const [connected, setConnected] = useState(false);
  const [dropped, setDropped] = useState(0);
  const [pendingCount, setPendingCount] = useState(0);

  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  const pendingRef = useRef<LogLine[]>([]);
  const lastIdRef = useRef<number>(0);
  const attemptRef = useRef<number>(0);

  const scopeKey = scopes.join(",");

  const flushPending = useCallback(() => {
    if (pendingRef.current.length === 0) return;
    const queued = pendingRef.current;
    pendingRef.current = [];
    setPendingCount(0);
    setBuffer((prev) => {
      const { next, overflow } = appendToRingBuffer(prev, queued, MAX_LOG_BUFFER);
      if (overflow > 0) {
        setDropped((d) => d + overflow);
      }
      return next;
    });
  }, []);

  useEffect(() => {
    if (!paused) {
      flushPending();
    }
  }, [paused, flushPending]);

  useEffect(() => {
    if (typeof EventSource === "undefined") {
      return;
    }

    let closed = false;
    let source: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    const activeScopes = scopeKey ? scopeKey.split(",") : [];

    // Reset stream state when scope changes
    lastIdRef.current = 0;
    attemptRef.current = 0;
    pendingRef.current = [];
    setBuffer([]);
    setDropped(0);
    setPendingCount(0);

    const handleEvent = (ev: Event) => {
      const data = (ev as MessageEvent<string>).data;
      if (typeof data !== "string") return;
      const parsed = parseLogLine(data);
      if (!parsed) return;

      if (parsed.id > lastIdRef.current) {
        lastIdRef.current = parsed.id;
      }

      if (pausedRef.current) {
        pendingRef.current.push(parsed);
        setPendingCount(pendingRef.current.length);
      } else {
        setBuffer((prev) => {
          const { next, overflow } = appendToRingBuffer(prev, [parsed], MAX_LOG_BUFFER);
          if (overflow > 0) {
            setDropped((d) => d + overflow);
          }
          return next;
        });
      }
    };

    const connect = () => {
      if (closed) return;
      const url = buildStreamUrl(lastIdRef.current, activeScopes);
      const es = new EventSource(url);
      source = es;

      es.addEventListener("open", () => {
        if (closed) return;
        attemptRef.current = 0;
        setConnected(true);
      });

      es.addEventListener("line", handleEvent);
      es.addEventListener("message", handleEvent);

      es.addEventListener("error", () => {
        if (closed) return;
        setConnected(false);
        es.close();
        if (source === es) {
          source = null;
        }
        const delay = BACKOFF_MS[Math.min(attemptRef.current, BACKOFF_MS.length - 1)];
        attemptRef.current += 1;
        reconnectTimer = setTimeout(connect, delay);
      });
    };

    connect();

    return () => {
      closed = true;
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
      }
      if (source) {
        source.close();
      }
      setConnected(false);
    };
  }, [scopeKey]);

  const lines = useMemo(() => filterLogLines(buffer, levels, q), [buffer, levels, q]);

  return {
    lines,
    allLines: buffer,
    connected,
    dropped,
    pendingCount,
    flushPending,
  };
}
