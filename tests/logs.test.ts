import { env as cfEnv } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import worker from "../src/index";
import type { Env } from "../src/types";
import { createLogStreamResponse, queryLogs } from "../src/v2/logs";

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
    PRIMARY_NODE_ID: "vps",
    SCOPES_JSON: JSON.stringify([
      { id: "vps", label: "VPS" },
      { id: "media", label: "Media" },
    ]),
    ...overrides,
  };
}

beforeEach(async () => {
  await cfEnv.DB.prepare("DELETE FROM log_lines").run();
});

describe("Log ingest, filtered query, and SSE tail", () => {
  it("caps ingest batch at 500 lines, truncates msg to 2048 chars, clamps future ts, and rejects v1 token", async () => {
    const env = makeEnv();
    const v1Res = await worker.fetch(
      new Request("http://localhost/api/ingest/logs", {
        method: "POST",
        headers: { Authorization: "Bearer v1-probe-token", "Content-Type": "application/json" },
        body: JSON.stringify({ node_id: "vps", lines: [] }),
      }),
      env,
    );
    expect(v1Res.status).toBe(403);

    const farFuture = Math.floor(Date.now() / 1000) + 86_400;
    const lines = Array.from({ length: 600 }, (_, i) => ({
      ts: i === 0 ? farFuture : 1_700_000_000 + i,
      nodeId: "vps",
      scope: i === 0 ? "media" : "unknown-scope",
      unit: "app",
      level: i === 0 ? "warn" : "invalid",
      msg: i === 0 ? "X".repeat(10 * 1024) : `line-${i}`,
    }));

    const res = await worker.fetch(
      new Request("http://localhost/api/ingest/logs", {
        method: "POST",
        headers: {
          Authorization: "Bearer agent-secret-token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ node_id: "vps", lines }),
      }),
      env,
    );
    expect(res.status).toBe(204);

    const countRow = await cfEnv.DB.prepare("SELECT COUNT(*) AS cnt FROM log_lines").first<{ cnt: number }>();
    expect(countRow?.cnt).toBe(500);

    const firstRow = await cfEnv.DB.prepare(
      "SELECT scope, level, ts, length(msg) AS len FROM log_lines ORDER BY id ASC LIMIT 1",
    ).first<{ scope: string; level: string; ts: number; len: number }>();
    expect(firstRow?.scope).toBe("media");
    expect(firstRow?.level).toBe("warn");
    expect(firstRow?.len).toBe(2048);
    expect(firstRow?.ts).toBeLessThanOrEqual(Math.floor(Date.now() / 1000) + 2);
  });

  it("matches q='50%' literally without SQL LIKE wildcard expansion", async () => {
    await cfEnv.DB.batch([
      cfEnv.DB.prepare("INSERT INTO log_lines (node_id, scope, unit, level, ts, msg) VALUES (?, ?, ?, ?, ?, ?)").bind(
        "vps",
        "vps",
        "disk",
        "warn",
        1_700_000_001,
        "Disk usage at 50% capacity",
      ),
      cfEnv.DB.prepare("INSERT INTO log_lines (node_id, scope, unit, level, ts, msg) VALUES (?, ?, ?, ?, ?, ?)").bind(
        "vps",
        "vps",
        "disk",
        "warn",
        1_700_000_002,
        "Disk usage at 500 MB free",
      ),
    ]);

    const res = await queryLogs(cfEnv.DB, { q: "50%" });
    expect(res.lines).toHaveLength(1);
    expect(res.lines[0].msg).toBe("Disk usage at 50% capacity");
  });

  it("streams SSE starting with retry: 3000, emits only ids > after in order, and closes by 55s", async () => {
    const stmts = Array.from({ length: 12 }, (_, i) =>
      cfEnv.DB.prepare("INSERT INTO log_lines (node_id, scope, unit, level, ts, msg) VALUES (?, ?, ?, ?, ?, ?)").bind(
        "vps",
        "vps",
        "app",
        "info",
        1_700_000_000 + i,
        `msg-${i + 1}`,
      ),
    );
    await cfEnv.DB.batch(stmts);

    const tenth = await cfEnv.DB.prepare("SELECT id FROM log_lines ORDER BY id ASC LIMIT 1 OFFSET 9").first<{
      id: number;
    }>();
    const afterId = tenth?.id ?? 10;

    let simulatedMs = 0;
    const req = new Request(`http://localhost/api/v2/logs/stream?after=${afterId}`);
    const response = createLogStreamResponse(req, new URL(req.url), makeEnv(), {
      maxDurationMs: 55_000,
      pollIntervalMs: 3_000,
      pingIntervalMs: 15_000,
      sleep: async (ms) => {
        simulatedMs += ms;
      },
    });

    expect(response.headers.get("content-type")).toContain("text/event-stream");
    expect(response.headers.get("cache-control")).toBe("no-store, no-transform");

    const text = await response.text();
    expect(text.startsWith("retry: 3000\n\n")).toBe(true);
    expect(text).toContain(": ping\n\n");
    expect(simulatedMs).toBe(55_000);

    const emittedIds = [...text.matchAll(/^id: (\d+)$/gm)].map((m) => Number(m[1]));
    expect(emittedIds).toHaveLength(2);
    expect(emittedIds[0]).toBeGreaterThan(afterId);
    expect(emittedIds[1]).toBeGreaterThan(emittedIds[0]);
  });

  it("filters GET /api/v2/logs by level, scope, and q", async () => {
    await cfEnv.DB.batch([
      cfEnv.DB.prepare("INSERT INTO log_lines (node_id, scope, unit, level, ts, msg) VALUES (?, ?, ?, ?, ?, ?)").bind(
        "vps",
        "media",
        "app",
        "error",
        1_700_000_001,
        "transcode error 50%",
      ),
      cfEnv.DB.prepare("INSERT INTO log_lines (node_id, scope, unit, level, ts, msg) VALUES (?, ?, ?, ?, ?, ?)").bind(
        "vps",
        "vps",
        "sys",
        "info",
        1_700_000_002,
        "routine check",
      ),
    ]);

    const res = await worker.fetch(
      new Request("http://localhost/api/v2/logs?level=error,warn&scope=media&q=50%25&limit=50"),
      makeEnv(),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { lines: Array<{ msg: string; level: string }>; cursor: number };
    expect(body.lines).toHaveLength(1);
    expect(body.lines[0].msg).toBe("transcode error 50%");
    expect(body.cursor).toBeGreaterThan(0);
  });

  it("stops querying immediately when SSE client cancels the stream", async () => {
    let sleeps = 0;
    const req = new Request("http://localhost/api/v2/logs/stream?after=1");
    const response = createLogStreamResponse(req, new URL(req.url), makeEnv(), {
      maxDurationMs: 55_000,
      pollIntervalMs: 3_000,
      sleep: async () => {
        sleeps += 1;
        await new Promise((r) => setTimeout(r, 5));
      },
    });

    const reader = response.body?.getReader();
    expect(reader).toBeDefined();
    if (!reader) return;

    const first = await reader.read();
    expect(new TextDecoder().decode(first.value)).toContain("retry: 3000");

    await reader.cancel();
    await new Promise((r) => setTimeout(r, 30));
    expect(sleeps).toBeLessThan(3);
  });
});
