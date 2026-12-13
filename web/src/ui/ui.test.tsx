import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Badge } from "./Badge";
import { BentoCard } from "./BentoCard";
import { Button } from "./Button";
import { Meter } from "./Meter";
import { SectionState } from "./SectionState";

describe("web/src/ui primitives", () => {
  it("applies bg-card-amber on amber BentoCard", () => {
    const { container } = render(
      <BentoCard tone="amber" title="HTTP & traffic">
        <span>14.2k</span>
      </BentoCard>,
    );
    expect(container.querySelector("section")).toHaveClass("bg-card-amber");
  });

  it("applies bg-warning-container on warning Badge", () => {
    render(<Badge tone="warning">High I/O</Badge>);
    expect(screen.getByText("High I/O")).toHaveClass("bg-warning-container");
  });

  it("renders Not reported yet and never calls children when section is unavailable", () => {
    const renderChildren = vi.fn(() => <div>Should not render</div>);
    render(
      <SectionState
        section={{ available: false, updatedAt: null, data: null, reason: "no_agent" }}
        isLoading={false}
        error={null}
      >
        {renderChildren}
      </SectionState>,
    );
    expect(screen.getByText("Not reported yet")).toBeInTheDocument();
    expect(renderChildren).not.toHaveBeenCalled();
  });

  it("calls children with data when section is available", () => {
    const renderChildren = vi.fn((items: string[]) => <div>Count: {items.length}</div>);
    render(
      <SectionState
        section={{ available: true, updatedAt: 1_700_000_000, data: ["a", "b"] }}
        isLoading={false}
        error={null}
      >
        {renderChildren}
      </SectionState>,
    );
    expect(renderChildren).toHaveBeenCalledWith(["a", "b"]);
    expect(screen.getByText("Count: 2")).toBeInTheDocument();
  });

  it("exposes aria-valuenow on Meter", () => {
    render(<Meter value={84} max={100} label="Cache" />);
    expect(screen.getByRole("meter", { name: "Cache" })).toHaveAttribute("aria-valuenow", "84");
  });

  it("disables busy Button and sets aria-busy", () => {
    render(<Button busy>Syncing…</Button>);
    const btn = screen.getByRole("button", { name: "Syncing…" });
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute("aria-busy", "true");
  });
});
