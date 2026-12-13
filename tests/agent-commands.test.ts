import { env as cfEnv } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { claimCommands, completeCommand, pollAgentCommands } from "../src/agent/commands";
import worker from "../src/index";
import type { Env } from "../src/types";

function makeEnv(overrides: Partial<Env> = {}): Env {
  return {
    DB: cfEnv.DB,
    ASSETS: { fetch: async () => new Response("ok") } as unknown as Fetcher,
    CF_ACCESS_TEAM_DOMAIN: "team.cloudflareaccess.com",
    CF_ACCESS_AUD: "user-aud",
    CF_INGEST_ACCESS_AUD: "ingest-aud",
    INGEST_BEARER_TOKEN: "v1-probe-token",
    AGENT_BEARER_TOKEN: "agent-secret-token",
    LOCAL_DEV_BYPASS: "true",
    ...overrides,
  };
}

async function insertQueued(id: string, target: string, createdAt: number) {
  await cfEnv.DB.prepare(
    `INSERT INTO ops_commands (id, kind, target, params_json, status, requested_by, created_at, intent_expires_at, confirmed_at)
     VALUES (?, 'job.run', ?, '{}', 'queued', 'ops@example.com', ?, ?, ?)`,
  )
    .bind(id, target, createdAt, createdAt + 120, createdAt)
    .run();
}

beforeEach(async () => {
  await cfEnv.DB.batch([cfEnv.DB.prepare("DELETE FROM ops_commands"), cfEnv.DB.prepare("DELETE FROM audit_log")]);
});

describe("Agent command claim and completion channel", () => {
  it("returns disjoint command sets for two concurrent claims", async () => {
    const now = 1_700_000_000;
    await insertQueued("cmd-1", "job-a", now - 10);
    await insertQueued("cmd-2", "job-b", now - 5);

    const [a, b] = await Promise.all([claimCommands(cfEnv.DB, now, 1), claimCommands(cfEnv.DB, now, 1)]);
    const idsA = a.map((c) => c.id);
    const idsB = b.map((c) => c.id);

    expect(idsA.length + idsB.length).toBe(2);
    expect(new Set([...idsA, ...idsB]).size).toBe(2);
  });

  it("expires a 12-minute-old queued command and never returns it", async () => {
    const now = 1_700_000_000;
    await insertQueued("stale-cmd", "job-old", now - 12 * 60);

    const claimed = await claimCommands(cfEnv.DB, now);
    expect(claimed).toEqual([]);

    const row = await cfEnv.DB.prepare("SELECT status FROM ops_commands WHERE id = 'stale-cmd'").first<{
      status: string;
    }>();
    expect(row?.status).toBe("expired");
  });

  it("caps output at 8 KiB, writes agent audit row, and returns 409 on duplicate completion", async () => {
    const now = 1_700_000_000;
    await insertQueued("cmd-run", "health-check-all", now - 5);
    const claimed = await claimCommands(cfEnv.DB, now);
    expect(claimed).toHaveLength(1);

    const longOut = "A".repeat(10 * 1024);
    const first = await completeCommand(cfEnv.DB, "cmd-run", { ok: true, exit_code: 0, output: longOut }, now + 5);
    expect(first.status).toBe(204);

    const stored = await cfEnv.DB.prepare(
      "SELECT status, length(output) AS len FROM ops_commands WHERE id = 'cmd-run'",
    ).first<{
      status: string;
      len: number;
    }>();
    expect(stored).toEqual({ status: "succeeded", len: 8192 });

    const second = await completeCommand(cfEnv.DB, "cmd-run", { ok: true, exit_code: 0, output: "dup" }, now + 6);
    expect(second.status).toBe(409);

    const audit = await cfEnv.DB.prepare(
      "SELECT actor, action FROM audit_log WHERE target = 'health-check-all'",
    ).first<{
      actor: string;
      action: string;
    }>();
    expect(audit).toEqual({ actor: "agent", action: "command.complete" });
  });

  it("rejects user JWT and v1 INGEST_BEARER_TOKEN on /api/agent/commands", async () => {
    const res = await worker.fetch(
      new Request("https://ops.example.com/api/agent/commands?wait=0", {
        headers: { "cf-access-jwt-assertion": "user.jwt.token" },
      }),
      makeEnv({ LOCAL_DEV_BYPASS: undefined }),
    );
    expect(res.status).toBe(403);

    const v1TokenRes = await worker.fetch(
      new Request("http://localhost/api/agent/commands?wait=0", {
        headers: { Authorization: "Bearer v1-probe-token" },
      }),
      makeEnv(),
    );
    expect(v1TokenRes.status).toBe(403);
  });

  it("claims and completes commands via HTTP /api/agent/commands and handles 400/404/405", async () => {
    const now = Math.floor(Date.now() / 1000);
    await insertQueued("cmd-http", "health-check-all", now - 2);
    const env = makeEnv();
    const headers = { Authorization: "Bearer agent-secret-token", "Content-Type": "application/json" };

    const badMethod = await worker.fetch(
      new Request("http://localhost/api/agent/commands", { method: "POST", headers }),
      env,
    );
    expect(badMethod.status).toBe(405);

    const pollRes = await worker.fetch(new Request("http://localhost/api/agent/commands?wait=0", { headers }), env);
    expect(pollRes.status).toBe(200);
    const claimed = (await pollRes.json()) as Array<{ id: string }>;
    expect(claimed.map((c) => c.id)).toEqual(["cmd-http"]);

    const badResult = await worker.fetch(
      new Request("http://localhost/api/agent/commands/cmd-http/result", {
        method: "POST",
        headers,
        body: JSON.stringify({ output: "missing ok" }),
      }),
      env,
    );
    expect(badResult.status).toBe(400);

    const missingResult = await worker.fetch(
      new Request("http://localhost/api/agent/commands/does-not-exist/result", {
        method: "POST",
        headers,
        body: JSON.stringify({ ok: false, exit_code: 1, output: "err" }),
      }),
      env,
    );
    expect(missingResult.status).toBe(404);

    const okResult = await worker.fetch(
      new Request("http://localhost/api/agent/commands/cmd-http/result", {
        method: "POST",
        headers,
        body: JSON.stringify({ ok: true, exit_code: 0, output: "all good" }),
      }),
      env,
    );
    expect(okResult.status).toBe(204);

    let sleeps = 0;
    const empty = await pollAgentCommands(
      cfEnv.DB,
      1,
      () => now,
      async () => {
        sleeps += 1;
        await insertQueued("cmd-late", "db-integrity", now);
      },
    );
    expect(sleeps).toBe(1);
    expect(empty.map((c) => c.id)).toEqual(["cmd-late"]);
  });
});
