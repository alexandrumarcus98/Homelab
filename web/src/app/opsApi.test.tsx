import { render, screen, waitFor } from "@testing-library/react";
import { Provider } from "react-redux";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SessionBanner } from "@/shell/SessionBanner";
import { opsApi } from "./opsApi";
import { createOpsStore } from "./store";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("web/src/app/opsApi", () => {
  it("sets session.expired and renders SessionBanner on 403", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: "Forbidden" }), { status: 403 })),
    );

    const store = createOpsStore();
    render(
      <Provider store={store}>
        <SessionBanner />
      </Provider>,
    );

    await store.dispatch(opsApi.endpoints.getSummary.initiate());

    expect(store.getState().session.expired).toBe(true);
    await waitFor(() => {
      expect(screen.getByText("Session expired: reload to sign in")).toBeInTheDocument();
    });
  });

  it("treats text/html 200 login redirects as session expiry", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response("<!doctype html><html><body>Cloudflare Access</body></html>", {
            status: 200,
            headers: { "content-type": "text/html; charset=utf-8" },
          }),
      ),
    );

    const store = createOpsStore();
    render(
      <Provider store={store}>
        <SessionBanner />
      </Provider>,
    );

    await store.dispatch(opsApi.endpoints.getSummary.initiate());

    expect(store.getState().session.expired).toBe(true);
    await waitFor(() => {
      expect(screen.getByText("Session expired: reload to sign in")).toBeInTheDocument();
    });
  });

  it("POSTs JSON with application/json content-type for createIntent", async () => {
    const fetchMock = vi.fn<typeof fetch>(
      async () =>
        new Response(
          JSON.stringify({
            intentId: "intent-1",
            kind: "job.run",
            target: "health-check-all",
            summary: "Run job health-check-all",
            destructive: false,
            expiresAt: 1_700_000_120,
          }),
          { status: 201, headers: { "content-type": "application/json" } },
        ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const store = createOpsStore();
    const res = await store.dispatch(
      opsApi.endpoints.createIntent.initiate({
        kind: "job.run",
        target: "health-check-all",
      }),
    );

    expect("data" in res && res.data?.intentId).toBe("intent-1");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/v2/actions/intents");
    expect(init?.method).toBe("POST");
    expect(init?.credentials).toBe("same-origin");
    const headers = (init?.headers ?? {}) as Record<string, string>;
    expect(headers["Content-Type"]).toBe("application/json");
    expect(JSON.parse(String(init?.body))).toEqual({
      kind: "job.run",
      target: "health-check-all",
    });
  });
});
