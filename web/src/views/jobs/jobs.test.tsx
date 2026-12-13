import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { unavailableSection } from "@/test/fixtures/ops";
import { renderAt } from "@/test/render";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("B8 Jobs & Cron", () => {
  it("shows error badge on non-zero exit and hides Run job now for non-runnable jobs", async () => {
    const user = userEvent.setup();
    renderAt("/jobs");

    expect(await screen.findByText("2 / 3 OK")).toBeInTheDocument();
    expect(screen.getByText("1 due")).toBeInTheDocument();

    const failedBadge = screen.getByText("Exit 2");
    expect(failedBadge).toHaveClass("bg-error-container");

    // First job (restic-backup) is runnable -> Run job now exists
    expect(screen.getByRole("button", { name: "Run job now" })).toBeInTheDocument();

    // Select read-only healthcheck job -> Run job now disappears
    await user.click(screen.getByRole("option", { name: /VPS watchdog ping/i }));
    expect(screen.queryByRole("button", { name: "Run job now" })).not.toBeInTheDocument();
  });

  it("shows 'Not reported yet' when jobs section is unavailable", async () => {
    renderAt("/jobs", {
      "/api/v2/jobs": { body: unavailableSection("no_agent") },
    });

    expect(await screen.findByText("Not reported yet")).toBeInTheDocument();
  });
});
