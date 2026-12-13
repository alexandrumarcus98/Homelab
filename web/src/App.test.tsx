import { createMemoryHistory } from "@tanstack/react-router";
import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "@/App";
import { createOpsStore } from "@/app/store";
import { createAppRouter } from "@/router";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("App", () => {
  it("renders the malex.ops mark with font-display", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              generatedAt: 1_700_000_000,
              viewer: { email: "ops@example.com" },
              status: { up: 4, total: 4 },
              headline: "All systems operational",
              nodes: [],
              scopes: [],
              traffic: { available: false, updatedAt: null, data: null, reason: "no_agent" },
              logs: { available: false, updatedAt: null, data: null, reason: "no_agent" },
              backups: { available: false, updatedAt: null, data: null, reason: "no_agent" },
              incidentsOpen: 0,
              links: { muuviesUrl: null },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
      ),
    );

    Object.defineProperty(window, "innerWidth", { writable: true, configurable: true, value: 1440 });
    const router = createAppRouter(createMemoryHistory({ initialEntries: ["/"] }));
    const store = createOpsStore();

    render(<App router={router} store={store} />);

    const mark = await waitFor(() => screen.getByText("malex.ops"));
    expect(mark).toBeInTheDocument();
    expect(mark).toHaveClass("font-display");
  });
});
