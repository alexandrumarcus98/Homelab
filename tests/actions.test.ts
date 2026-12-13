import { env as cfEnv } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { confirmIntent, createIntent } from "../src/actions/intents";
import type { ActionIntent, ActionStatus } from "../src/contract/v2";
import worker from "../src/index";
import type { Env } from "../src/types";

function makeEnv(overrides: Partial<Env> = {}): Env {
  return {
    DB: cfEnv.DB,
    ASSETS: { fetch: async () => new Response("ok") } as unknown as Fetcher,
    CF_ACCESS_TEAM_DOMAIN: "team.cloudflareaccess.com",
    CF_ACCESS_AUD: "user-aud",
    LOCAL_DEV_BYPASS: "true",
    ...overrides,
  };
}

function sameOriginHeaders(): Record<string, string> {
  return {
    Origin: "http://localhost",
    "Sec-Fetch-Site": "same-origin",
    "Content-Type": "application/json",
  };
}

beforeEach(async () => {
  await cfEnv.DB.batch([cfEnv.DB.prepare("DELETE FROM ops_commands"), cfEnv.DB.prepare("DELETE FROM audit_log")]);
});

describe("Guarded action intents, confirm, CSRF, and audit log", () => {
  it("allows only one concurrent confirm (202 + 409) and audits both", async () => {
    const created = await createIntent(
      cfEnv.DB,
      { kind: "container.restart", target: "caddy" },
      "ops@example.com",
      1_700_000_000,
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const [a, b] = await Promise.all([
      confirmIntent(cfEnv.DB, created.data.intentId, "ops@example.com", 1_700_000_010),
      confirmIntent(cfEnv.DB, created.data.intentId, "ops@example.com", 1_700_000_010),
    ]);

    const statuses = [a.status, b.status].sort((x, y) => x - y);
    expect(statuses).toEqual([202, 409]);

    const audits = await cfEnv.DB.prepare("SELECT action FROM audit_log ORDER BY id").all<{ action: string }>();
    expect(audits.results?.map((r) => r.action)).toEqual(["intent.create", "intent.confirm", "intent.confirm"]);
  });

  it("returns 410 for expired intent (+121s) and 403 for another actor", async () => {
    const created = await createIntent(
      cfEnv.DB,
      { kind: "job.run", target: "health-check-all" },
      "alice@example.com",
      1_700_000_000,
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const wrongActor = await confirmIntent(cfEnv.DB, created.data.intentId, "bob@example.com", 1_700_000_010);
    expect(wrongActor.status).toBe(403);

    const expired = await confirmIntent(cfEnv.DB, created.data.intentId, "alice@example.com", 1_700_000_121);
    expect(expired.status).toBe(410);

    const audits = await cfEnv.DB.prepare("SELECT actor, action FROM audit_log ORDER BY id").all<{
      actor: string;
      action: string;
    }>();
    expect(audits.results).toHaveLength(3);
  });

  it("enforces CSRF, target validation, rate limit (11th -> 429), and lists confirmed actions", async () => {
    const env = makeEnv();

    const csrfBlocked = await worker.fetch(
      new Request("http://localhost/api/v2/actions/intents", {
        method: "POST",
        headers: { Origin: "https://evil.example", "Sec-Fetch-Site": "cross-site", "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "job.run", target: "health-check-all" }),
      }),
      env,
    );
    expect(csrfBlocked.status).toBe(403);

    const badTarget = await worker.fetch(
      new Request("http://localhost/api/v2/actions/intents", {
        method: "POST",
        headers: sameOriginHeaders(),
        body: JSON.stringify({ kind: "container.restart", target: "../x" }),
      }),
      env,
    );
    expect(badTarget.status).toBe(400);

    const badKind = await worker.fetch(
      new Request("http://localhost/api/v2/actions/intents", {
        method: "POST",
        headers: sameOriginHeaders(),
        body: JSON.stringify({ kind: "unknown.kind", target: "foo" }),
      }),
      env,
    );
    expect(badKind.status).toBe(400);

    const badParams = await worker.fetch(
      new Request("http://localhost/api/v2/actions/intents", {
        method: "POST",
        headers: sameOriginHeaders(),
        body: JSON.stringify({ kind: "job.run", target: "health-check-all", params: "nope" }),
      }),
      env,
    );
    expect(badParams.status).toBe(400);

    let lastIntentId = "";
    for (let i = 0; i < 10; i++) {
      const res = await worker.fetch(
        new Request("http://localhost/api/v2/actions/intents", {
          method: "POST",
          headers: sameOriginHeaders(),
          body: JSON.stringify({ kind: "job.run", target: "health-check-all" }),
        }),
        env,
      );
      expect(res.status).toBe(201);
      const data = (await res.json()) as ActionIntent;
      lastIntentId = data.intentId;
    }

    const eleventh = await worker.fetch(
      new Request("http://localhost/api/v2/actions/intents", {
        method: "POST",
        headers: sameOriginHeaders(),
        body: JSON.stringify({ kind: "job.run", target: "health-check-all" }),
      }),
      env,
    );
    expect(eleventh.status).toBe(429);

    const confirmed = await worker.fetch(
      new Request(`http://localhost/api/v2/actions/intents/${lastIntentId}/confirm`, {
        method: "POST",
        headers: sameOriginHeaders(),
      }),
      env,
    );
    expect(confirmed.status).toBe(202);
    const statusBody = (await confirmed.json()) as ActionStatus;
    expect(statusBody.status).toBe("queued");

    const fetched = await worker.fetch(new Request(`http://localhost/api/v2/actions/${lastIntentId}`), env);
    expect(fetched.status).toBe(200);

    const listRes = await worker.fetch(new Request("http://localhost/api/v2/actions?limit=10"), env);
    expect(listRes.status).toBe(200);
    const list = (await listRes.json()) as ActionStatus[];
    expect(list).toHaveLength(1);
    expect(list[0].id).toBe(lastIntentId);

    const missingAction = await worker.fetch(new Request("http://localhost/api/v2/actions/missing-id"), env);
    expect(missingAction.status).toBe(404);

    const missingConfirm = await worker.fetch(
      new Request("http://localhost/api/v2/actions/intents/missing-id/confirm", {
        method: "POST",
        headers: sameOriginHeaders(),
      }),
      env,
    );
    expect(missingConfirm.status).toBe(404);

    const wrongMethod = await worker.fetch(new Request("http://localhost/api/v2/actions/intents"), env);
    expect(wrongMethod.status).toBe(405);
  });
});
