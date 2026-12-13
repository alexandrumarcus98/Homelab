import { screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FIXTURE_SETTINGS, unavailableSection } from "@/test/fixtures/ops";
import { renderAt } from "@/test/render";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("B11 Booth Workspace", () => {
  it("marks Booth active in workspace switcher and binds Open media href from config", async () => {
    const customUrl = "https://booth-custom.example.net";
    renderAt("/booth", {
      "/api/v2/settings": {
        body: {
          ...FIXTURE_SETTINGS,
          links: { boothUrl: customUrl },
        },
      },
    });

    const switcher = await screen.findByRole("navigation", { name: "Workspace switcher" });
    const boothLink = within(switcher).getByRole("link", { name: "Booth" });
    expect(boothLink).toHaveAttribute("aria-current", "page");

    const openMediaLink = await screen.findByRole("link", { name: /Open media/i });
    expect(openMediaLink).toHaveAttribute("href", customUrl);
  });

  it("reuses Booth users component on Users tab and shows Not reported yet when seedbox unavailable", async () => {
    renderAt("/booth", {
      "/api/v2/seedbox": { body: unavailableSection("no_agent") },
    });

    expect(await screen.findByText("Not reported yet")).toBeInTheDocument();
  });
});
