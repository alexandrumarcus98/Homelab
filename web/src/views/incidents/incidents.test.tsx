import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { unavailableSection } from "@/test/fixtures/ops";
import { renderAt } from "@/test/render";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("B9 Incidents & Updates", () => {
  it("computes 30d MTTR as 2m 57s and hides open incidents on Resolved tab", async () => {
    const user = userEvent.setup();
    renderAt("/incidents");

    expect(await screen.findByText("2m 57s")).toBeInTheDocument();
    expect(screen.getByText("4 pending")).toBeInTheDocument();

    // Open tab active by default
    const openPanel = screen.getByRole("tabpanel");
    expect(within(openPanel).getByText("Seedbox tunnel RTT elevated")).toBeInTheDocument();

    // Switch to Resolved tab -> hides open incident, shows resolved ones
    await user.click(screen.getByRole("tab", { name: /Resolved/i }));
    const resolvedPanel = screen.getByRole("tabpanel");
    expect(within(resolvedPanel).getByText("Edge 5xx burst")).toBeInTheDocument();
    expect(within(resolvedPanel).queryByText("Seedbox tunnel RTT elevated")).not.toBeInTheDocument();
  });

  it("shows 'Not reported yet' when pending updates section is unavailable", async () => {
    renderAt("/incidents", {
      "/api/v2/updates": { body: unavailableSection("no_agent") },
    });

    expect((await screen.findAllByText("Not reported yet")).length).toBeGreaterThanOrEqual(1);
  });
});
