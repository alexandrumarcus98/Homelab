import type { LogLine, LogVolumeRange } from "@contract";
import { Pause, Play, Radio, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { POLL_MS, useGetLogsQuery, useGetLogVolumeQuery, useGetSummaryQuery, usePollInterval } from "@/app/opsApi";
import { filterLogLines, MAX_LOG_BUFFER, useLogStream } from "@/app/useLogStream";
import { useScopes } from "@/lib/scope";
import { PageHeader } from "@/shell/PageHeader";
import { Badge } from "@/ui/Badge";
import { BentoCard } from "@/ui/BentoCard";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Mono } from "@/ui/Mono";
import { SectionState } from "@/ui/SectionState";
import { LogInspector } from "./LogInspector";
import { LogTable } from "./LogTable";
import { LogVolumeChart } from "./LogVolumeChart";
import { fmtWindowUtc } from "./levels";
import { useLogWindow } from "./useLogWindow";

/** Server cap on one /api/v2/logs page; a window with more lines shows the newest this many. */
const WINDOW_LIMIT = 500;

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

  const {
    lines: liveLines,
    allLines,
    connected,
    dropped,
    pendingCount,
    flushPending,
  } = useLogStream({
    levels: activeLevels,
    scopes,
    q: query,
    paused,
  });

  const [volumeRange, setVolumeRange] = useState<LogVolumeRange>("6h");
  const volumePoll = usePollInterval(POLL_MS.logVolume);
  const scopeParam = scopes.length > 0 ? scopes.join(",") : undefined;
  const volume = useGetLogVolumeQuery({ range: volumeRange, scope: scopeParam }, { pollingInterval: volumePoll });

  const { window: logWindow, setWindow } = useLogWindow();
  const windowQuery = useGetLogsQuery(
    logWindow ? { since: logWindow.since, until: logWindow.until, scope: scopeParam, limit: WINDOW_LIMIT } : undefined,
    { skip: !logWindow },
  );
  const windowLines = logWindow ? (windowQuery.data?.lines ?? []) : null;

  const sourceLines = windowLines ?? allLines;
  const lines = useMemo(
    () => (windowLines ? filterLogLines(windowLines, activeLevels, query) : liveLines),
    [windowLines, activeLevels, query, liveLines],
  );

  const counts = useMemo(() => {
    let error = 0;
    let warn = 0;
    let info = 0;
    for (const l of sourceLines) {
      if (l.level === "error") error += 1;
      else if (l.level === "warn") warn += 1;
      else if (l.level === "info") info += 1;
    }
    return { all: sourceLines.length, error, warn, info };
  }, [sourceLines]);

  const selectedLine = useMemo(
    () => (selectedId !== null ? (lines.find((l) => l.id === selectedId) ?? null) : null),
    [lines, selectedId],
  );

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

      <LogVolumeChart
        volume={volume.data}
        isLoading={volume.isLoading}
        isError={volume.isError}
        range={volumeRange}
        onRangeChange={setVolumeRange}
        selected={logWindow}
        onSelect={(w) => {
          setSelectedId(null);
          setWindow(w);
        }}
      />

      <div className="flex flex-wrap items-center justify-between gap-gutter-md rounded-lg border border-outline-variant bg-surface-container p-gutter-md">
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
                    : "border border-outline-variant bg-surface-high text-on-surface-variant hover:bg-surface-highest",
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
            className="w-full rounded-full border border-outline-variant bg-surface-high py-1.5 pr-3 pl-9 text-body-md text-on-surface placeholder:text-on-surface-variant focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          />
        </div>
      </div>

      {logWindow ? (
        <div className="flex flex-wrap items-center justify-between gap-gutter-md rounded-md bg-surface-container px-gutter-lg py-gutter-sm text-body-md text-on-surface">
          <span>
            Showing lines from <Mono size="sm">{fmtWindowUtc(logWindow.since, logWindow.until)}</Mono>
            {windowLines && windowLines.length >= WINDOW_LIMIT ? ` (newest ${WINDOW_LIMIT})` : ""}. The live tail keeps
            running in the background.
          </span>
          <Button
            variant="primary"
            icon={Radio}
            onClick={() => {
              setSelectedId(null);
              setWindow(null);
            }}
          >
            Back to live
          </Button>
        </div>
      ) : null}

      {!logWindow && paused && pendingCount > 0 ? (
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
            title={logWindow ? "Lines in window" : "Log stream"}
            actions={
              logWindow ? (
                <Badge tone="info">{fmtWindowUtc(logWindow.since, logWindow.until)}</Badge>
              ) : (
                <Badge tone={connected ? "success" : "warning"}>
                  {paused ? "Paused" : connected ? "Connected" : "Offline"}
                </Badge>
              )
            }
          >
            {lines.length === 0 ? (
              <p className="py-6 text-body-md text-on-surface-variant">
                {logWindow
                  ? windowQuery.isFetching
                    ? "Loading lines for this window…"
                    : windowQuery.isError
                      ? "Could not load lines for this window."
                      : "No lines in this window match the filters."
                  : "Waiting for redacted log lines…"}
              </p>
            ) : (
              <LogTable
                lines={lines}
                selectedId={selectedId}
                onSelect={(l) => setSelectedId(l.id)}
                label={logWindow ? "Log lines in the selected window" : "Live log lines"}
              />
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
