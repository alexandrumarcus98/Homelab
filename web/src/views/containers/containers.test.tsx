import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { unavailableSection } from "@/test/fixtures/ops";
import { renderAt } from "@/test/render";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("B3 Containers & Services", () => {
  it("excludes aux-paused units from attention count and shows Paused (aux) badge", async () => {
    renderAt("/containers");

    expect(await screen.findByText("3 / 4 active")).toBeInTheDocument();

    const attentionHeading = screen.getByRole("heading", { name: "Attention" });
    const attentionCard = attentionHeading.closest("section");
    expect(attentionCard).not.toBeNull();
    expect(within(attentionCard as HTMLElement).getByText("1")).toBeInTheDocument();

    expect(screen.getByText("Paused (aux)")).toBeInTheDocument();
  });

  it("opens destructive confirm dialog when clicking Restart container", async () => {
    const user = userEvent.setup();
    renderAt("/containers");

    const restartBtn = await screen.findByRole("button", { name: "Restart container" });
    await user.click(restartBtn);

    expect(await screen.findByText(/This is destructive/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
  });

  it("shows 'Not reported yet' when containers section is unavailable", async () => {
    renderAt("/containers", {
      "/api/v2/containers": { body: unavailableSection("no_agent") },
    });

    expect(await screen.findByText("Not reported yet")).toBeInTheDocument();
  });

  it("hides out-of-scope units when scope filter is set", async () => {
    renderAt("/containers?scope=site");

    expect(await screen.findByRole("option", { name: /caddy-edge/i })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /booth-app/i })).not.toBeInTheDocument();
  });
});
