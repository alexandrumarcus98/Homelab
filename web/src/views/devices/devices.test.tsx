import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { FIXTURE_DEVICES, FIXTURE_NOW, unavailableSection } from "@/test/fixtures/ops";
import { renderAt } from "@/test/render";

beforeEach(() => {
  window.localStorage.clear();
});

describe("Home devices", () => {
  it("groups devices into online and offline with short ids instead of addresses", async () => {
    renderAt("/devices");

    const online = await screen.findByRole("list", { name: "Online devices" });
    expect(within(online).getByText("Living room TV")).toBeInTheDocument();
    expect(within(online).getByText("Unknown device")).toBeInTheDocument();
    expect(within(online).getByText("dev-4b02")).toBeInTheDocument();
    expect(within(online).getByText("New")).toBeInTheDocument();
    expect(within(online).getAllByRole("img", { name: /Online \d+ of the last 24 hours/ })).toHaveLength(2);

    const offline = screen.getByRole("list", { name: "Offline devices" });
    expect(within(offline).getByText("Washer")).toBeInTheDocument();
    expect(within(offline).getByText("Usually online")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/([0-9a-f]{2}:){5}[0-9a-f]{2}/i);
  });

  it("announces a new unknown device and remembers the dismissal", async () => {
    const user = userEvent.setup();
    renderAt("/devices");

    const banner = await screen.findByText(/A new unknown device joined the network/);
    expect(banner).toHaveTextContent("dev-4b02");
    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText(/A new unknown device joined/)).not.toBeInTheDocument();
    expect(window.localStorage.getItem("malex-ops-devices-dismissed")).toContain("4b02aa99cc11");
  });

  it("filters by status and searches by vendor", async () => {
    const user = userEvent.setup();
    renderAt("/devices");
    await screen.findByRole("list", { name: "Online devices" });

    const filters = screen.getByRole("group", { name: "Filter devices" });
    await user.click(within(filters).getByRole("button", { name: /^Offline/ }));
    expect(screen.queryByRole("list", { name: "Online devices" })).not.toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Offline devices" })).toBeInTheDocument();

    await user.click(within(filters).getByRole("button", { name: /^All/ }));
    await user.type(screen.getByRole("searchbox", { name: "Search devices" }), "samsung");
    expect(screen.getByText("Living room TV")).toBeInTheDocument();
    expect(screen.queryByText("Washer")).not.toBeInTheDocument();
  });

  it("opens a detail panel with the short id and 7-day presence", async () => {
    const user = userEvent.setup();
    renderAt("/devices");

    await user.click(await screen.findByRole("button", { name: /Living room TV, online/ }));
    const dialog = await screen.findByRole("dialog", { name: "Living room TV" });
    expect(within(dialog).getByText("dev-a1b2")).toBeInTheDocument();
    expect(within(dialog).getByText("Before tracking began")).toBeInTheDocument();
    expect(await within(dialog).findByText("7-day presence")).toBeInTheDocument();
    expect(within(dialog).getByRole("img", { name: /^Today: online/ })).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Close details" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeps showing the last list with a warning when the report is stale", async () => {
    renderAt("/devices", {
      "/api/v2/devices": {
        body: { available: false, reason: "stale", updatedAt: FIXTURE_NOW - 1500, data: FIXTURE_DEVICES },
      },
    });

    expect(await screen.findByText(/The home agent may be offline/)).toBeInTheDocument();
    expect(screen.getByText("Stale")).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Online devices" })).toBeInTheDocument();
  });

  it("explains how to start when no agent has reported", async () => {
    renderAt("/devices", {
      "/api/v2/devices": { body: unavailableSection("no_agent") },
    });

    expect(await screen.findByText("No agent has reported yet")).toBeInTheDocument();
  });
});
