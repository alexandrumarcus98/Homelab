import { screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FIXTURE_NETWORK, FIXTURE_NOW, unavailableSection } from "@/test/fixtures/ops";
import { renderAt } from "@/test/render";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("B4 Network & WireGuard", () => {
  it("maps 200s handshake to idle, warns on cert <= tlsWarnDays, and never renders peer keys", async () => {
    const sneakyNetwork = {
      ...FIXTURE_NETWORK,
      wg: {
        iface: "wg0",
        peers: FIXTURE_NETWORK.wg?.peers.map((p, idx) =>
          idx === 0 ? { ...p, publicKey: "SECRET_WG_PUBLIC_KEY_SHOULD_NEVER_RENDER" } : p,
        ),
      },
    };

    renderAt("/network", {
      "/api/v2/network": { body: { available: true, updatedAt: FIXTURE_NOW, data: sneakyNetwork } },
    });

    expect(await screen.findByText("1 / 3 peers")).toBeInTheDocument();
    expect(screen.getByText("idle")).toBeInTheDocument();

    const expiringCertBadge = screen.getByText("10d left").closest("span");
    expect(expiringCertBadge).not.toBeNull();
    expect(expiringCertBadge?.parentElement ?? expiringCertBadge).toHaveClass("bg-warning-container");

    expect(screen.queryByText(/SECRET_WG_PUBLIC_KEY_SHOULD_NEVER_RENDER/)).not.toBeInTheDocument();
  });

  it("shows 'Not reported yet' when network section is unavailable", async () => {
    renderAt("/network", {
      "/api/v2/network": { body: unavailableSection("stale") },
    });

    expect(await screen.findByText("Not reported yet")).toBeInTheDocument();
  });
});
