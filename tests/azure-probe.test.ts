import { afterEach, describe, expect, it, vi } from "vitest";
import { checkTarget, getTargets, runProbeAndPush } from "../azure-probe/src/probeLogic";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("azure-probe probeLogic", () => {
  it("parses custom PROBE_TARGETS_JSON and falls back safely on invalid JSON", () => {
    const custom = getTargets({
      PROBE_TARGETS_JSON: JSON.stringify([{ label: "app", url: "https://app.example.com/health", parseJson: true }]),
    });
    expect(custom).toEqual([{ label: "app", url: "https://app.example.com/health", checkHealthJson: true }]);
    expect(getTargets({ PROBE_TARGETS_JSON: "not-json" }).length).toBeGreaterThan(0);
  });

  it("cancels non-JSON response bodies and marks non-JSON HTTP 200 health responses as failed", async () => {
    const cancelMock = vi.fn(async () => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/api/health")) {
          return {
            status: 200,
            ok: true,
            json: async () => {
              throw new SyntaxError("Unexpected token <");
            },
            body: { cancel: cancelMock },
          } as unknown as Response;
        }
        return {
          status: 200,
          ok: true,
          body: { cancel: cancelMock },
        } as unknown as Response;
      }),
    );

    const htmlRes = await checkTarget({ label: "site", url: "https://example.com/" });
    expect(htmlRes.ok).toBe(true);
    expect(cancelMock).toHaveBeenCalledTimes(1);

    const healthBadJson = await checkTarget({
      label: "api",
      url: "https://api.example.com/api/health",
      checkHealthJson: true,
    });
    expect(healthBadJson.ok).toBe(false);
    expect(healthBadJson.text).toContain("api:200-BADJSON");
  });

  it("handles ingest POST network errors without throwing and logs cleanly", async () => {
    const cancelMock = vi.fn(async () => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("ops.example.com")) {
          throw new Error("connect ETIMEDOUT");
        }
        if (url.includes("/api/health")) {
          return new Response(JSON.stringify({ status: "healthy", db_ok: true, service: "media-api" }), {
            status: 200,
          });
        }
        return {
          status: 200,
          ok: true,
          body: { cancel: cancelMock },
        } as unknown as Response;
      }),
    );

    const logs: string[] = [];
    const errors: string[] = [];
    const res = await runProbeAndPush(
      {
        DASHBOARD_INGEST_URL: "https://ops.example.com/api/ingest/node",
        DASHBOARD_INGEST_TOKEN: "secret-should-not-leak",
        PROBE_NODE_ID: "eu-probe",
        PROBE_REGION: "eu-west",
      },
      {
        log: (...args: unknown[]) => logs.push(String(args[0] ?? "")),
        error: (...args: unknown[]) => errors.push(String(args[0] ?? "")),
      },
      { retryDelaysMs: [0, 0] },
    );

    expect(res.allOk).toBe(true);
    expect(res.pushed).toBe(false);
    expect(res.summary).toContain("[eu-west]");
    expect(errors.some((e) => e.includes("Ingest push failed") && e.includes("connect ETIMEDOUT"))).toBe(true);
    expect(errors.join("\n")).not.toContain("secret-should-not-leak");
  });

  it("retries transient 503 ingest push responses and succeeds on retry", async () => {
    let pushAttempts = 0;
    const cancelMock = vi.fn(async () => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("ops.example.com")) {
          pushAttempts += 1;
          return {
            status: pushAttempts === 1 ? 503 : 202,
            ok: pushAttempts > 1,
            body: { cancel: cancelMock },
          } as unknown as Response;
        }
        if (url.includes("/api/health")) {
          return new Response(JSON.stringify({ status: "healthy", db_ok: true, service: "media-api" }), {
            status: 200,
          });
        }
        return { status: 200, ok: true, body: { cancel: cancelMock } } as unknown as Response;
      }),
    );

    const res = await runProbeAndPush(
      {
        DASHBOARD_INGEST_URL: "https://ops.example.com/api/ingest/node",
        DASHBOARD_INGEST_TOKEN: "test-token",
      },
      {},
      { retryDelaysMs: [0, 0] },
    );

    expect(pushAttempts).toBe(2);
    expect(res.pushed).toBe(true);
    expect(res.status).toBe(202);
    expect(res.healthcheckPinged).toBe(false);
  });

  it("pings HEALTHCHECKS_PING_URL after a successful ingest push", async () => {
    const cancelMock = vi.fn(async () => {});
    const hcCalls: Array<{ url: string; method?: string; body?: BodyInit | null }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes("hc-ping.example.com")) {
          hcCalls.push({ url, method: init?.method, body: init?.body });
          return { status: 200, ok: true, body: { cancel: cancelMock } } as unknown as Response;
        }
        if (url.includes("ops.example.com")) {
          return { status: 202, ok: true, body: { cancel: cancelMock } } as unknown as Response;
        }
        if (url.includes("/api/health")) {
          return new Response(JSON.stringify({ status: "healthy", db_ok: true }), { status: 200 });
        }
        return { status: 200, ok: true, body: { cancel: cancelMock } } as unknown as Response;
      }),
    );

    const logs: string[] = [];
    const errors: string[] = [];
    const res = await runProbeAndPush(
      {
        DASHBOARD_INGEST_URL: "https://ops.example.com/api/ingest/node",
        DASHBOARD_INGEST_TOKEN: "test-token",
        HEALTHCHECKS_PING_URL: "https://hc-ping.example.com/00000000-0000-0000-0000-000000000000",
        PROBE_REGION: "eu-west",
      },
      {
        log: (...args: unknown[]) => logs.push(String(args[0] ?? "")),
        error: (...args: unknown[]) => errors.push(String(args[0] ?? "")),
      },
      { retryDelaysMs: [0] },
    );

    expect(res.pushed).toBe(true);
    expect(res.healthcheckPinged).toBe(true);
    expect(hcCalls).toHaveLength(1);
    expect(hcCalls[0].method).toBe("POST");
    expect(String(hcCalls[0].body)).toContain("[eu-west]");
    expect(errors).toHaveLength(0);
    expect(logs.join("\n")).not.toContain("00000000-0000-0000-0000-000000000000");
  });

  it.each([401, 403])("logs explicit service token error and skips Healthchecks ping on HTTP %i", async (status) => {
    const cancelMock = vi.fn(async () => {});
    let hcCalled = false;
    let pushAttempts = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("hc-ping.example.com")) {
          hcCalled = true;
          return { status: 200, ok: true, body: { cancel: cancelMock } } as unknown as Response;
        }
        if (url.includes("ops.example.com")) {
          pushAttempts += 1;
          return { status, ok: false, body: { cancel: cancelMock } } as unknown as Response;
        }
        if (url.includes("/api/health")) {
          return new Response(JSON.stringify({ status: "healthy", db_ok: true }), { status: 200 });
        }
        return { status: 200, ok: true, body: { cancel: cancelMock } } as unknown as Response;
      }),
    );

    const errors: string[] = [];
    const res = await runProbeAndPush(
      {
        DASHBOARD_INGEST_URL: "https://ops.example.com/api/ingest/node",
        DASHBOARD_INGEST_TOKEN: "secret-bearer-token",
        HEALTHCHECKS_PING_URL: "https://hc-ping.example.com/secret-hc-id",
      },
      { error: (...args: unknown[]) => errors.push(String(args[0] ?? "")) },
      { retryDelaysMs: [0, 0] },
    );

    expect(pushAttempts).toBe(1);
    expect(res.pushed).toBe(false);
    expect(res.status).toBe(status);
    expect(res.healthcheckPinged).toBe(false);
    expect(hcCalled).toBe(false);
    expect(errors.some((e) => e.includes(`HTTP ${status}`) && e.includes("service token rejected or expired"))).toBe(
      true,
    );
    if (status === 403) {
      expect(errors.some((e) => e.includes("PROBE_NODE_ID not allowlisted"))).toBe(true);
    }
    expect(errors.join("\n")).not.toContain("secret-bearer-token");
    expect(errors.join("\n")).not.toContain("secret-hc-id");
  });

  it("handles Healthchecks ping failures gracefully without leaking URL or failing push result", async () => {
    const cancelMock = vi.fn(async () => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("hc-ping.example.com")) {
          return { status: 500, ok: false, body: { cancel: cancelMock } } as unknown as Response;
        }
        if (url.includes("ops.example.com")) {
          return { status: 202, ok: true, body: { cancel: cancelMock } } as unknown as Response;
        }
        if (url.includes("/api/health")) {
          return new Response(JSON.stringify({ status: "healthy", db_ok: true }), { status: 200 });
        }
        return { status: 200, ok: true, body: { cancel: cancelMock } } as unknown as Response;
      }),
    );

    const errors: string[] = [];
    const res = await runProbeAndPush(
      {
        DASHBOARD_INGEST_URL: "https://ops.example.com/api/ingest/node",
        DASHBOARD_INGEST_TOKEN: "test-token",
        HEALTHCHECKS_PING_URL: "https://hc-ping.example.com/secret-hc-id",
      },
      { error: (...args: unknown[]) => errors.push(String(args[0] ?? "")) },
      { retryDelaysMs: [0] },
    );

    expect(res.pushed).toBe(true);
    expect(res.healthcheckPinged).toBe(false);
    expect(errors.some((e) => e.includes("Healthchecks ping returned HTTP 500"))).toBe(true);
    expect(errors.join("\n")).not.toContain("secret-hc-id");
  });

  it("does not leak URL or credentials when Healthchecks fetch throws a URL-bearing error", async () => {
    const cancelMock = vi.fn(async () => {});
    const secretUrl = "https://user:pass@hc-ping.example.com/secret-hc-id";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("hc-ping.example.com")) {
          throw new TypeError(`Request cannot be constructed from a URL that includes credentials: ${secretUrl}`);
        }
        if (url.includes("ops.example.com")) {
          return { status: 202, ok: true, body: { cancel: cancelMock } } as unknown as Response;
        }
        if (url.includes("/api/health")) {
          return new Response(JSON.stringify({ status: "healthy", db_ok: true }), { status: 200 });
        }
        return { status: 200, ok: true, body: { cancel: cancelMock } } as unknown as Response;
      }),
    );

    const errors: string[] = [];
    const res = await runProbeAndPush(
      {
        DASHBOARD_INGEST_URL: "https://ops.example.com/api/ingest/node",
        DASHBOARD_INGEST_TOKEN: "test-token",
        HEALTHCHECKS_PING_URL: secretUrl,
      },
      { error: (...args: unknown[]) => errors.push(String(args[0] ?? "")) },
      { retryDelaysMs: [0] },
    );

    expect(res.pushed).toBe(true);
    expect(res.healthcheckPinged).toBe(false);
    expect(errors.some((e) => e.includes("Healthchecks ping failed (TypeError)"))).toBe(true);
    expect(errors.join("\n")).not.toContain("secret-hc-id");
    expect(errors.join("\n")).not.toContain("user:pass");
  });
});
