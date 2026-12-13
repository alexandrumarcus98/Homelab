import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FIXTURE_SUMMARY, unavailableSection } from "@/test/fixtures/ops";
import { renderAt } from "@/test/render";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("B2 Infrastructure Overview", () => {
  it("renders hero status 3 of 4, amber card 14.2k, and node inspector on selection", async () => {
    const user = userEvent.setup();
    renderAt("/");

    expect(await screen.findByText(/System status: 3 of 4 nodes online/i)).toBeInTheDocument();
    expect(screen.getByText("14.2k")).toBeInTheDocument();

    const seedboxOption = await screen.findByRole("option", { name: /seedbox-01/i });
    await user.click(seedboxOption);

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "seedbox-01" })).toBeInTheDocument();
    });
  });

  it("shows 'Not reported yet' in the amber card when traffic is unavailable", async () => {
    renderAt("/", {
      "/api/v2/summary": {
        body: {
          ...FIXTURE_SUMMARY,
          traffic: unavailableSection("no_agent"),
        },
      },
    });

    expect(await screen.findByText("Not reported yet")).toBeInTheDocument();
    expect(screen.queryByText("14.2k")).not.toBeInTheDocument();
  });

  it("filters out-of-scope nodes when scope search param is active", async () => {
    renderAt("/?scope=site");

    expect(await screen.findByRole("option", { name: /site\.example\.com/i })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /seedbox-01/i })).not.toBeInTheDocument();
  });
});
