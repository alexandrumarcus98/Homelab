import type { LogLine } from "@contract";
import { act, renderHook, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { useLogStream } from "@/app/useLogStream";
import { FIXTURE_NOW, FIXTURE_SUMMARY, unavailableSection } from "@/test/fixtures/ops";
import { renderAt } from "@/test/render";
import { parseLogWindow } from "./useLogWindow";

class MockEventSource {
  static instances: MockEventSource[] = [];
  readonly url: string;
  closed = false;
  private listeners = new Map<string, Set<(ev: Event) => void>>();

  constructor(url: string) {
    this.url = url;
    MockEventSource.instances.push(this);
  }

  addEventListener(type: string, cb: (ev: Event) => void) {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(cb);
  }

  removeEventListener(type: string, cb: (ev: Event) => void) {
    this.listeners.get(type)?.delete(cb);
  }

  close() {
    this.closed = true;
  }

  emitOpen() {
    for (const cb of this.listeners.get("open") ?? []) {
      cb(new Event("open"));
    }
  }

  emitLine(line: LogLine) {
    const ev = new MessageEvent("line", { data: JSON.stringify(line) });
    for (const cb of this.listeners.get("line") ?? []) {
      cb(ev);
    }
  }

  emitError() {
    for (const cb of this.listeners.get("error") ?? []) {
      cb(new Event("error"));
    }
  }
}

function makeLine(id: number, level: LogLine["level"] = "info", msg = `log message ${id}`): LogLine {
  return {
    id,
    ts: FIXTURE_NOW + id,
    nodeId: "vps-01",
    scope: "vps",
    unit: "ops-agent.service",
    level,
    msg,
  };
}

// The lazy /logs route pulls in Recharts; warm the module once so findBy* waits measure rendering, not a cold import.
beforeAll(async () => {
  await import("./LogsView");
}, 30_000);

beforeEach(() => {
  MockEventSource.instances = [];
  vi.stubGlobal("EventSource", MockEventSource);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("B6 Live Logs", () => {
  it("caps the ring buffer at 1,000 lines and reports dropped === 200 after 1,200 lines", () => {
    const { result } = renderHook(() => useLogStream());
    const es = MockEventSource.instances[0];
    expect(es).toBeDefined();

    act(() => {
      es.emitOpen();
      for (let i = 1; i <= 1200; i += 1) {
        es.emitLine(makeLine(i));
      }
    });

    expect(result.current.lines).toHaveLength(1000);
    expect(result.current.lines[0]?.id).toBe(201);
    expect(result.current.lines[999]?.id).toBe(1200);
    expect(result.current.dropped).toBe(200);
  });

  it("buffers incoming lines while paused and increments pending count without changing visible count", () => {
    const { result, rerender } = renderHook(({ paused }: { paused: boolean }) => useLogStream({ paused }), {
      initialProps: { paused: false },
    });
    const es = MockEventSource.instances[0];

    act(() => {
      es.emitOpen();
      es.emitLine(makeLine(1));
      es.emitLine(makeLine(2));
    });
    expect(result.current.lines).toHaveLength(2);

    rerender({ paused: true });

    act(() => {
      es.emitLine(makeLine(3));
      es.emitLine(makeLine(4));
      es.emitLine(makeLine(5));
    });

    expect(result.current.lines).toHaveLength(2);
    expect(result.current.pendingCount).toBe(3);

    rerender({ paused: false });
    expect(result.current.lines).toHaveLength(5);
    expect(result.current.pendingCount).toBe(0);
  });

  it("reconnects after EventSource error with after=<lastId>", () => {
    vi.useFakeTimers();
    renderHook(() => useLogStream());

    const first = MockEventSource.instances[0];
    act(() => {
      first.emitOpen();
      first.emitLine(makeLine(42));
      first.emitError();
    });

    expect(first.closed).toBe(true);
    expect(MockEventSource.instances).toHaveLength(1);

    act(() => {
      vi.advanceTimersByTime(1000);
    });

    expect(MockEventSource.instances).toHaveLength(2);
    expect(MockEventSource.instances[1]?.url).toContain("after=42");
  });

  it("hides INFO rows when WARN pill is selected in LogsView", async () => {
    const user = userEvent.setup();
    renderAt("/logs");

    await screen.findByRole("heading", { name: "Live Logs" });
    const es = MockEventSource.instances[MockEventSource.instances.length - 1];
    expect(es).toBeDefined();

    act(() => {
      es.emitOpen();
      es.emitLine(makeLine(1, "info", "Routine info heartbeat"));
      es.emitLine(makeLine(2, "warn", "Disk usage warning"));
    });

    expect(await screen.findByText("Routine info heartbeat")).toBeInTheDocument();
    expect(screen.getByText("Disk usage warning")).toBeInTheDocument();

    const levelGroup = screen.getByRole("group", { name: "Filter by log level" });
    const warnBtn = within(levelGroup).getByRole("button", { name: /WARN/i });
    await user.click(warnBtn);

    expect(screen.getByText("Disk usage warning")).toBeInTheDocument();
    expect(screen.queryByText("Routine info heartbeat")).not.toBeInTheDocument();
  });

  it("shows 'Not reported yet' in summary bento cards when logs summary is unavailable", async () => {
    renderAt("/logs", {
      "/api/v2/summary": {
        body: {
          ...FIXTURE_SUMMARY,
          logs: unavailableSection("no_agent"),
        },
      },
    });

    expect((await screen.findAllByText("Not reported yet")).length).toBeGreaterThanOrEqual(1);
  });
});

function calledUrls(fetchMock: { mock: { calls: unknown[][] } }): string[] {
  return fetchMock.mock.calls.map(([input]) =>
    typeof input === "string" ? input : input instanceof URL ? input.toString() : (input as Request).url,
  );
}

describe("Live Logs volume chart and log table", () => {
  it("shows per-level totals for the range and refetches when the range changes", async () => {
    const user = userEvent.setup();
    const { fetchMock } = renderAt("/logs");

    const totals = await screen.findByRole("list", { name: "Totals by level" });
    await within(totals).findByText("14");
    expect(within(totals).getByText("Error").parentElement).toHaveTextContent("Error2");
    expect(within(totals).getByText("Warn").parentElement).toHaveTextContent("Warn4");
    expect(within(totals).getByText("Debug").parentElement).toHaveTextContent("Debug1");
    expect(calledUrls(fetchMock).some((u) => u.includes("/api/v2/logs/volume?range=6h"))).toBe(true);

    const rangeGroup = screen.getByRole("group", { name: "Volume time range" });
    await user.click(within(rangeGroup).getByRole("button", { name: "1h" }));
    expect(within(rangeGroup).getByRole("button", { name: "1h" })).toHaveAttribute("aria-pressed", "true");
    expect(calledUrls(fetchMock).some((u) => u.includes("/api/v2/logs/volume?range=1h"))).toBe(true);
  });

  it("opens a time window from the URL, loads it with since/until, and Back to live clears it", async () => {
    const user = userEvent.setup();
    const since = FIXTURE_NOW - 300;
    const { fetchMock, router } = renderAt(`/logs?since=${since}&until=${since + 300}`);

    expect(await screen.findByRole("heading", { name: "Lines in window" })).toBeInTheDocument();
    expect(await screen.findByText("Tunnel probe timed out after 5000ms")).toBeInTheDocument();
    expect(calledUrls(fetchMock).some((u) => u.includes(`since=${since}`) && u.includes(`until=${since + 300}`))).toBe(
      true,
    );

    await user.click(screen.getByRole("button", { name: "Back to live" }));
    expect(await screen.findByRole("heading", { name: "Log stream" })).toBeInTheDocument();
    expect(router.state.location.search).not.toHaveProperty("since");
  });

  it("sorts rows by severity, most severe first, when the Level header is clicked", async () => {
    const user = userEvent.setup();
    const since = FIXTURE_NOW - 300;
    renderAt(`/logs?since=${since}&until=${since + 300}`);

    const table = await screen.findByRole("table", { name: "Log lines in the selected window" });
    await within(table).findByText("Tunnel probe timed out after 5000ms");
    const levelsInOrder = () =>
      within(table)
        .getAllByRole("row")
        .slice(1)
        .map((row) => within(row).getAllByRole("cell")[1]?.textContent);

    expect(levelsInOrder()).toEqual(["info", "warn", "error"]);
    await user.click(within(table).getByRole("button", { name: /Level/ }));
    expect(levelsInOrder()).toEqual(["error", "warn", "info"]);
    expect(within(table).getByRole("columnheader", { name: /Level/ })).toHaveAttribute("aria-sort", "descending");
  });

  it("selects a line for the inspector when its row is clicked", async () => {
    const user = userEvent.setup();
    const since = FIXTURE_NOW - 300;
    renderAt(`/logs?since=${since}&until=${since + 300}`);

    const rowButton = await screen.findByRole("button", { name: "Tunnel probe timed out after 5000ms" });
    await user.click(rowButton);
    expect(rowButton).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByText("Select a log line to inspect its full details.")).not.toBeInTheDocument();
  });

  it("ignores windows that are inverted, non-integer or longer than 15 minutes", () => {
    expect(parseLogWindow(100, 400)).toEqual({ since: 100, until: 400 });
    expect(parseLogWindow(400, 100)).toBeNull();
    expect(parseLogWindow(100, 100 + 901)).toBeNull();
    expect(parseLogWindow(100.5, 400)).toBeNull();
    expect(parseLogWindow(undefined, 400)).toBeNull();
  });
});
