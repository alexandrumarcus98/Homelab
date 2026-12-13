import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { THEME_STORAGE_KEY } from "@/lib/theme";
import { FIXTURE_SETTINGS, unavailableSection } from "@/test/fixtures/ops";
import { renderAt } from "@/test/render";

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("B10 Settings & Security", () => {
  it("renders read-only notice, omits all write buttons, and binds Appearance to localStorage", async () => {
    const user = userEvent.setup();
    renderAt("/settings");

    expect(await screen.findByText("Read-only: change these on the host or in Booth.")).toBeInTheDocument();
    expect(await screen.findByText("30d")).toBeInTheDocument();

    const buttons = screen.getAllByRole("button");
    for (const btn of buttons) {
      expect(btn.textContent ?? "").not.toMatch(/save|rotate|register|change email/i);
    }

    await user.click(screen.getByRole("radio", { name: "Light" }));
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");

    await user.click(screen.getByRole("radio", { name: "System" }));
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
  });

  it("shows 'Not reported yet' when hostUsers and boothUsers are unavailable", async () => {
    renderAt("/settings", {
      "/api/v2/settings": {
        body: {
          ...FIXTURE_SETTINGS,
          hostUsers: unavailableSection("no_agent"),
          boothUsers: unavailableSection("disabled"),
        },
      },
    });

    expect((await screen.findAllByText("Not reported yet")).length).toBeGreaterThanOrEqual(2);
  });
});
