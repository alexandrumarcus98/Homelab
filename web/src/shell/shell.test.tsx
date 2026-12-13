import type { Summary } from "@contract";
import { createMemoryHistory } from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "@/App";
import { createOpsStore } from "@/app/store";
import { parseScopes } from "@/lib/scope";
import { createAppRouter } from "@/router";
import { RAIL_STORAGE_KEY } from "@/shell/Rail";

function makeSummary(overrides: Partial<Summary> = {}): Summary {
  return {
    generatedAt: 1_700_000_000,
    viewer: { email: "ops@example.com" },
    status: { up: 3, total: 4 },
    headline: "One node degraded",
    nodes: [],
    scopes: [
      { id: "site", label: "Site" },
      { id: "media", label: "Media" },
      { id: "seedbox", label: "Seedbox" },
      { id: "vps", label: "VPS" },
    ],
    traffic: { available: false, updatedAt: null, data: null, reason: "no_agent" },
    logs: { available: true, updatedAt: 1_700_000_000, data: { linesPerMin: 12, warn1h: 2 } },
    backups: { available: false, updatedAt: null, data: null, reason: "no_agent" },
    incidentsOpen: 1,
    links: { muuviesUrl: "https://media.example.com" },
    ...overrides,
  };
}

function stubSummaryFetch(summary: Summary = makeSummary()) {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(JSON.stringify(summary), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    ),
  );
}

function setViewportWidth(width: number) {
  Object.defineProperty(window, "innerWidth", { writable: true, configurable: true, value: width });
  act(() => {
    window.dispatchEvent(new Event("resize"));
  });
}

beforeEach(() => {
  window.localStorage.clear();
  setViewportWidth(1440);
  stubSummaryFetch();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("web/src/shell", () => {
  it("persists collapsed rail state in localStorage across remounts", async () => {
    const user = userEvent.setup();
    const router1 = createAppRouter(createMemoryHistory({ initialEntries: ["/"] }));
    const { unmount } = render(<App router={router1} store={createOpsStore()} />);

    const collapseBtn = await screen.findByRole("button", { name: "Collapse sidebar" });
    expect(collapseBtn).toHaveAttribute("aria-expanded", "true");

    await user.click(collapseBtn);

    expect(window.localStorage.getItem(RAIL_STORAGE_KEY)).toBe("collapsed");
    expect(screen.getByRole("button", { name: "Expand sidebar" })).toHaveAttribute("aria-expanded", "false");

    unmount();

    const router2 = createAppRouter(createMemoryHistory({ initialEntries: ["/"] }));
    render(<App router={router2} store={createOpsStore()} />);
    expect(await screen.findByRole("button", { name: "Expand sidebar" })).toHaveAttribute("aria-expanded", "false");
  });

  it("renders 3/4 status chip with warn dot for degraded cluster", async () => {
    const router = createAppRouter(createMemoryHistory({ initialEntries: ["/"] }));
    render(<App router={router} store={createOpsStore()} />);

    expect(await screen.findByText("3/4")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "warn" })).toBeInTheDocument();
  });

  it("syncs scope pill clicks to URL search param and clears on All", async () => {
    const user = userEvent.setup();
    const router = createAppRouter(createMemoryHistory({ initialEntries: ["/"] }));
    render(<App router={router} store={createOpsStore()} />);

    const mediaBtn = await screen.findByRole("button", { name: "Media" });
    const seedboxBtn = screen.getByRole("button", { name: "Seedbox" });
    const allBtn = screen.getByRole("button", { name: "All" });

    await user.click(mediaBtn);
    await user.click(seedboxBtn);

    await waitFor(() => {
      expect((router.state.location.search as Record<string, unknown>).scope).toBe("media,seedbox");
    });

    await user.click(allBtn);

    await waitFor(() => {
      expect((router.state.location.search as Record<string, unknown>).scope).toBeUndefined();
    });
  });

  it("parses scope strings ignoring empty entries", () => {
    expect(parseScopes("a,,b")).toEqual(["a", "b"]);
    expect(parseScopes(undefined)).toEqual([]);
  });

  it("shows mobile menu drawer with 9 nav links at 390px and refocuses trigger on Esc", async () => {
    const user = userEvent.setup();
    setViewportWidth(390);

    const router = createAppRouter(createMemoryHistory({ initialEntries: ["/"] }));
    render(<App router={router} store={createOpsStore()} />);

    const menuBtn = await screen.findByRole("button", { name: "Open navigation" });
    await user.click(menuBtn);

    const mobileNav = await screen.findByRole("navigation", { name: "Mobile navigation" });
    expect(within(mobileNav).getAllByRole("link")).toHaveLength(9);

    await user.keyboard("{Escape}");

    await waitFor(() => {
      expect(screen.queryByRole("navigation", { name: "Mobile navigation" })).not.toBeInTheDocument();
    });
    expect(menuBtn).toHaveFocus();
  });

  it("redirects legacy /infra route to /containers", async () => {
    const router = createAppRouter(createMemoryHistory({ initialEntries: ["/infra"] }));
    render(<App router={router} store={createOpsStore()} />);

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/containers");
    });
    expect(await screen.findByRole("heading", { name: "Containers & Services" })).toBeInTheDocument();
  });
});
