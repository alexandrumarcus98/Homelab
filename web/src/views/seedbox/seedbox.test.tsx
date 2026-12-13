import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { unavailableSection } from "@/test/fixtures/ops";
import { renderAt } from "@/test/render";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("B5 Seedbox & Downloads", () => {
  it("filters by Seeding, sorts by Size largest first, and opens destructive confirm on Blacklist & re-search", async () => {
    const user = userEvent.setup();
    renderAt("/seedbox");

    expect(await screen.findByText(/2 \/ 3 Healthy/i)).toBeInTheDocument();
    expect(screen.getByText("free")).toBeInTheDocument();

    const queueList = screen.getByRole("listbox", { name: "Seedbox queue" });

    // Sort by Size -> largest item (18.2 GB Documentary.S01) comes first
    const sortSelect = screen.getByLabelText("Sort queue");
    await user.selectOptions(sortSelect, "size");
    const options = within(queueList).getAllByRole("option");
    expect(options[0]).toHaveTextContent("Documentary.S01.2160p.REMUX");

    // Filter by Seeding -> hides downloading item
    const statusSelect = screen.getByLabelText("Filter by status");
    await user.selectOptions(statusSelect, "seeding");
    expect(within(queueList).getByRole("option", { name: /Documentary\.S01/i })).toBeInTheDocument();
    expect(within(queueList).queryByRole("option", { name: /Sample\.Film/i })).not.toBeInTheDocument();

    // Blacklist & re-search opens destructive confirm dialog
    await user.click(screen.getByRole("button", { name: /Blacklist & re-search/i }));
    expect(await screen.findByText(/This is destructive/i)).toBeInTheDocument();
  });

  it("shows 'Not reported yet' when seedbox section is unavailable", async () => {
    renderAt("/seedbox", {
      "/api/v2/seedbox": { body: unavailableSection("no_agent") },
    });

    expect(await screen.findByText("Not reported yet")).toBeInTheDocument();
  });
});
