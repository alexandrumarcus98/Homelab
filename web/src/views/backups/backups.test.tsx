import { screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { unavailableSection } from "@/test/fixtures/ops";
import { renderAt } from "@/test/render";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("B7 DB & Backups", () => {
  it("orders Restic snapshots newest first with Latest badge and flags failed SQLite checks", async () => {
    renderAt("/backups");

    expect(await screen.findByText("3 tables")).toBeInTheDocument();
    expect(screen.getByText("1 DBs OK")).toBeInTheDocument();

    const snapList = screen.getByRole("list", { name: "Restic snapshots" });
    const items = within(snapList).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("e5f6a7b8");
    expect(items[0]).toHaveTextContent("Latest");
    expect(items[1]).toHaveTextContent("a1b2c3d4");

    const failedBadge = screen.getByText("Failed");
    expect(failedBadge).toHaveClass("bg-error-container");
  });

  it("shows 'Not reported yet' when backups section is unavailable", async () => {
    renderAt("/backups", {
      "/api/v2/backups": { body: unavailableSection("no_agent") },
    });

    expect((await screen.findAllByText("Not reported yet")).length).toBeGreaterThanOrEqual(1);
  });
});
