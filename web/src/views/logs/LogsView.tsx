import type { LogLine } from "@contract";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Pause, Play, Search } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { POLL_MS, useGetSummaryQuery, usePollInterval } from "@/app/opsApi";
import { MAX_LOG_BUFFER, useLogStream } from "@/app/useLogStream";
import { useScopes } from "@/lib/scope";
import { PageHeader } from "@/shell/PageHeader";
import { Badge } from "@/ui/Badge";
import { BentoCard } from "@/ui/BentoCard";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Mono } from "@/ui/Mono";
import { SectionState } from "@/ui/SectionState";
import { LogInspector } from "./LogInspector";
import { LogRow } from "./LogRow";

type LevelFilter = "all" | "error" | "warn" | "info";

const LEVEL_PILLS: Array<{ id: LevelFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "error", label: "ERROR" },
  { id: "warn", label: "WARN" },
  { id: "info", label: "INFO" },
];

export function LogsView() {
  const [levelFilter, setLevelFilter] = useState<LevelFilter>("all");
  const [query, setQuery] = useState("");
  const [paused, setPaused] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);

  const { selected: scopes } = useScopes();
  const pollMs = usePollInterval(POLL_MS.summary);
  const {
    data: summary,
    isLoading: summaryLoading,
    error: summaryError,
  } = useGetSummaryQuery(undefined, {
    pollingInterval: pollMs,
  });

  const activeLevels = useMemo<LogLine["level"][]>(() => (levelFilter === "all" ? [] : [levelFilter]), [levelFilter]);

  const { lines, allLines, connected, dropped, pendingCount, flushPending } = useLogStream({
    levels: activeLevels,
    scopes,
    q: query,
    paused,
  });

  const counts = useMemo(() => {
    let error = 0;
    let warn = 0;
    let info = 0;
    for (const l of allLines) {
      if (l.level === "error") error += 1;
      else if (l.level === "warn") warn += 1;
      else if (l.level === "info") info += 1;
    }
    return { all: allLines.length, error, warn, info };
  }, [allLines]);

  const selectedLine = useMemo(
    () => (selectedId !== null ? (lines.find((l) => l.id === selectedId) ?? null) : null),
    [lines, selectedId],
  );

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const virtualizer = useVirtualizer({
    count: lines.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 36,
    overscan: 10,
    initialRect: { width: 800, height: 480 },
    observeElementRect: (instance, cb) => {
      const el = instance.scrollElement;
      if (!el) return;
      const measure = () => {
        const rect = el.getBoundingClientRect();
        cb({
          width: rect.width > 0 ? rect.width : 800,
          height: rect.height > 0 ? rect.height : 480,
        });
      };
      measure();
      if (typeof ResizeObserver === "undefined") return;
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    },
  });

  const handleResume = () => {
    setPaused(false);
    flushPending();
  };

  return (
    <div className="space-y-gutter-xl">
      <PageHeader
        title="Live Logs"
        description="Redacted real-time journald and container log stream."
        actions={
          <Button
            variant={paused ? "primary" : "secondary"}
            icon={paused ? Play : Pause}
            onClick={() => (paused ? handleResume() : setPaused(true))}
          >
            {paused ? "Resume tail" : "Pause tail"}
          </Button>
        }
      />

      <div className="grid grid-cols-1 gap-gutter-xl md:grid-cols-3">
        <BentoCard tone="amber" title="Warnings (1h)">
          <SectionState bare section={summary?.logs} isLoading={summaryLoading} error={summaryError}>
            {(logs) => (
              <div>
                <p className="num text-display-lg">{logs.warn1h}</p>
                <p className="text-body-sm opacity-80">warnings & errors in last hour</p>
              </div>
            )}
          </SectionState>
        </BentoCard>

        <BentoCard tone="lilac" title="Ingest rate /min">
          <SectionState bare section={summary?.logs} isLoading={summaryLoading} error={summaryError}>
            {(logs) => (
              <div>
                <p className="num text-display-lg">{logs.linesPerMin}</p>
                <p className="text-body-sm opacity-80">lines ingested per minute</p>
              </div>
            )}
          </SectionState>
        </BentoCard>

        <BentoCard tone="olive" title="Retention 24 h">
          <div className="space-y-1">
            <p className="num text-display-lg">24 h</p>
            <div className="flex flex-wrap items-center gap-2 text-body-sm opacity-85">
              <span>{connected ? "Stream live" : "Reconnecting…"}</span>
              <span>·</span>
              <Mono size="sm">
                {allLines.length}/{MAX_LOG_BUFFER}
              </Mono>
              {dropped > 0 ? <Mono size="sm">({dropped} dropped)</Mono> : null}
            </div>
          </div>
        </BentoCard>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-gutter-md rounded-lg border border-outline-variant bg-surface-lowest p-gutter-md">
        <fieldset aria-label="Filter by log level" className="m-0 flex flex-wrap items-center gap-1.5 border-0 p-0">
          {LEVEL_PILLS.map((pill) => {
            const active = levelFilter === pill.id;
            return (
              <button
                key={pill.id}
                type="button"
                aria-pressed={active}
                onClick={() => setLevelFilter(pill.id)}
                className={[
                  "inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-label-sm cursor-pointer transition-colors duration-(--dur-state-change)",
                  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
                  active
                    ? "bg-primary text-on-primary"
                    : "border border-outline-variant bg-surface-low text-on-surface-variant hover:bg-surface-container",
                ].join(" ")}
              >
                <span>{pill.label}</span>
                <Mono size="sm">{counts[pill.id]}</Mono>
              </button>
            );
          })}
        </fieldset>

        <div className="relative min-w-52 flex-1 sm:max-w-xs">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-on-surface-variant"
            aria-hidden="true"
          />
          <input
            type="search"
            aria-label="Search logs"
            placeholder="Filter message or unit…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="w-full rounded-full border border-outline-variant bg-surface-low py-1.5 pr-3 pl-9 text-body-md text-on-surface placeholder:text-on-surface-variant focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          />
        </div>
      </div>

      {paused && pendingCount > 0 ? (
        <div className="flex items-center justify-between gap-gutter-md rounded-md bg-tertiary-container px-gutter-lg py-gutter-sm text-body-md text-on-tertiary-container">
          <span>
            <Mono size="sm">{pendingCount}</Mono> new lines: Resume
          </span>
          <Button variant="primary" onClick={handleResume}>
            Resume
          </Button>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-gutter-xl xl:grid-cols-12">
        <div className="xl:col-span-8">
          <Card
            title="Log stream"
            actions={
              <Badge tone={connected ? "success" : "warning"}>
                {paused ? "Paused" : connected ? "Connected" : "Offline"}
              </Badge>
            }
          >
            {lines.length === 0 ? (
              <p className="py-6 text-body-md text-on-surface-variant">Waiting for redacted log lines…</p>
            ) : (
              <div
                ref={scrollRef}
                className="h-[30rem] overflow-auto rounded-md border border-outline-variant bg-surface-lowest"
              >
                <div className="relative w-full" style={{ height: `${virtualizer.getTotalSize()}px` }}>
                  {virtualizer.getVirtualItems().map((vRow) => {
                    const line = lines[vRow.index];
                    if (!line) return null;
                    return (
                      <div
                        key={line.id}
                        className="absolute top-0 left-0 w-full border-b border-outline-variant/50"
                        style={{
                          height: `${vRow.size}px`,
                          transform: `translateY(${vRow.start}px)`,
                        }}
                      >
                        <LogRow line={line} selected={selectedId === line.id} onSelect={(l) => setSelectedId(l.id)} />
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </Card>
        </div>

        <div className="xl:col-span-4 xl:sticky xl:top-gutter-xl xl:self-start">
          <LogInspector line={selectedLine} />
        </div>
      </div>
    </div>
  );
}

export default LogsView;
