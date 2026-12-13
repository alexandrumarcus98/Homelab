import { env as cfEnv } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearIsolateCaches } from "../src/api";
import { runScheduledTasks } from "../src/cron";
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
    PRIMARY_NODE_ID: "vps",
    ...overrides,
  };
}

function ingestHeaders(): Record<string, string> {
  return {
    Authorization: "Bearer agent-secret-token",
    "Content-Type": "application/json",
  };
}

beforeEach(async () => {
  clearIsolateCaches();
  await cfEnv.DB.batch([
    cfEnv.DB.prepare("DELETE FROM ops_snapshots"),
    cfEnv.DB.prepare("DELETE FROM log_lines"),
    cfEnv.DB.prepare("DELETE FROM ops_commands"),
    cfEnv.DB.prepare("DELETE FROM audit_log"),
    cfEnv.DB.prepare("DELETE FROM probe_samples"),
    cfEnv.DB.prepare("DELETE FROM vps_snapshots"),
    cfEnv.DB.prepare("DELETE FROM incidents"),
    cfEnv.DB.prepare("DELETE FROM incident_state"),
    cfEnv.DB.prepare("DELETE FROM cache_kv"),
  ]);
});

describe("POST /api/ingest/v2 and retention", () => {
  it("stores valid units and network sections, stripping sensitive WireGuard fields", async () => {
    const env = makeEnv();
    const res = await worker.fetch(
      new Request("http://localhost/api/ingest/v2", {
        method: "POST",
        headers: ingestHeaders(),
        body: JSON.stringify({
          schema_version: 2,
          node_id: "vps",
          collected_at: 1_700_000_000,
          sections: {
            units: [
              {
                id: "docker:caddy",
                name: "caddy",
                nodeId: "vps",
                scope: "site",
                runtime: "docker",
                state: "running",
                health: "ok",
                cpuPct: 1.5,
                memBytes: 64_000_000,
                uptimeSec: 3600,
                restarts: 0,
                image: "caddy:2",
                bindings: ["127.0.0.1:8080"],
                aux: false,
                actions: ["container.restart", "invalid.action"],
              },
            ],
            network: {
              wg: {
                iface: "wg0",
                peers: [
                  {
                    name: "laptop",
                    allowedIps: "192.0.2.2/32",
                    latestHandshakeSec: 12,
                    rxBytes: 1024,
                    txBytes: 2048,
                    publicKey: "SHOULD_NEVER_BE_STORED_KEY",
                    endpoint: "198.51.100.5:51820",
                  },
                ],
              },
              firewall: {
                active: true,
                defaultIncoming: "deny",
                rules: [{ port: "443", proto: "tcp", action: "allow", comment: "HTTPS" }],
              },
              fail2ban: [{ name: "sshd", banned: 2, totalBanned: 40 }],
              certs: [{ host: "example.com", expiresAt: 1_710_000_000 }],
            },
            backups: {
              restic: [{ id: "snap1234", time: 1_699_990_000, sizeBytes: 5_000_000, durationSec: 12.5 }],
              databases: [
                {
                  name: "app.db",
                  nodeId: "vps",
                  engine: "sqlite",
                  sizeBytes: 1024,
                  lastCheckAt: 1_699_990_000,
                  checkOk: true,
                },
              ],
            },
            jobs: [
              {
                id: "health-check-all",
                name: "Health check",
                nodeId: "vps",
                kind: "cron",
                schedule: "*/5 * * * *",
                nextRunAt: 1_700_000_300,
                lastRunAt: 1_700_000_000,
                lastExit: 0,
                lastDurationSec: 2,
                lastOutput: "OK",
                runnable: true,
              },
            ],
            updates: [{ name: "openssl", nodeId: "vps", from: "3.0.1", to: "3.0.2", kind: "security" }],
            seedbox: {
              downBps: 5000,
              upBps: 1000,
              freeBytes: 500_000_000,
              activeTorrents: 1,
              queue: [
                {
                  id: "a".repeat(40),
                  name: "Sample Movie",
                  category: "movies",
                  state: "downloading",
                  progress: 55.5,
                  sizeBytes: 1_000_000,
                  downBps: 5000,
                  upBps: 1000,
                  ratio: 0.5,
                  etaSec: 120,
                  seeds: 10,
                  peers: 3,
                },
              ],
              services: [{ name: "Radarr", ok: true, latencyMs: 12, version: "5.0" }],
              maintenance: {
                stalled: 0,
                arrWarnings: 1,
                duplicates: 0,
                items: [{ id: "radarr:7", title: "Stuck item", source: "radarr", message: "No files found" }],
              },
            },
            host_users: [{ name: "ops", sudo: true, keyFingerprints: ["SHA256:abcd...wxyz"] }],
            muuvies_users: [
              { username: "alex", role: "admin", emailMasked: "alex@example.com", passkeys: 2, active: true },
            ],
          },
        }),
      }),
      env,
    );

    expect(res.status).toBe(204);
    const rows = await cfEnv.DB.prepare("SELECT section, payload_json FROM ops_snapshots ORDER BY section").all<{
      section: string;
      payload_json: string;
    }>();
    expect(rows.results?.length).toBe(8);

    const networkRow = rows.results?.find((r) => r.section === "network");
    expect(networkRow?.payload_json).toBeDefined();
    expect(networkRow?.payload_json).not.toContain("publicKey");
    expect(networkRow?.payload_json).not.toContain("SHOULD_NEVER_BE_STORED_KEY");
    expect(networkRow?.payload_json).not.toContain("198.51.100.5");

    const usersRow = rows.results?.find((r) => r.section === "muuvies_users");
    expect(usersRow?.payload_json).toContain("a***@e***.com");
    expect(usersRow?.payload_json).not.toContain("alex@example.com");
  });

  it("clamps future collected_at to server time and rejects v1 INGEST_BEARER_TOKEN", async () => {
    const env = makeEnv();
    const v1TokenRes = await worker.fetch(
      new Request("http://localhost/api/ingest/v2", {
        method: "POST",
        headers: {
          Authorization: "Bearer v1-probe-token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ schema_version: 2, node_id: "vps", collected_at: 1_700_000_000, sections: {} }),
      }),
      env,
    );
    expect(v1TokenRes.status).toBe(403);

    const farFuture = Math.floor(Date.now() / 1000) + 86_400;
    const res = await worker.fetch(
      new Request("http://localhost/api/ingest/v2", {
        method: "POST",
        headers: ingestHeaders(),
        body: JSON.stringify({
          schema_version: 2,
          node_id: "vps",
          collected_at: farFuture,
          sections: { updates: [] },
        }),
      }),
      env,
    );
    expect(res.status).toBe(204);

    const stored = await cfEnv.DB.prepare(
      "SELECT collected_at, received_at FROM ops_snapshots WHERE node_id = 'vps' AND section = 'updates'",
    ).first<{ collected_at: number; received_at: number }>();
    expect(stored).not.toBeNull();
    expect(stored?.collected_at).toBeLessThanOrEqual(stored?.received_at ?? 0);
  });

  it("skips a section with wrong type while keeping valid sibling sections", async () => {
    const env = makeEnv();
    const res = await worker.fetch(
      new Request("http://localhost/api/ingest/v2", {
        method: "POST",
        headers: ingestHeaders(),
        body: JSON.stringify({
          schema_version: 2,
          node_id: "vps",
          collected_at: 1_700_000_000,
          sections: {
            units: "not-an-array",
            updates: [{ name: "curl", nodeId: "vps", from: "8.0", to: "8.1", kind: "package" }],
          },
        }),
      }),
      env,
    );

    expect(res.status).toBe(204);
    const rows = await cfEnv.DB.prepare("SELECT section FROM ops_snapshots").all<{ section: string }>();
    expect(rows.results?.map((r) => r.section)).toEqual(["updates"]);
  });

  it("rejects schema_version != 2, non-primary node_id, user JWT, and oversized >256KiB bodies", async () => {
    const env = makeEnv();

    const badVer = await worker.fetch(
      new Request("http://localhost/api/ingest/v2", {
        method: "POST",
        headers: ingestHeaders(),
        body: JSON.stringify({ schema_version: 1, node_id: "vps", collected_at: 1_700_000_000, sections: {} }),
      }),
      env,
    );
    expect(badVer.status).toBe(400);

    const wrongNode = await worker.fetch(
      new Request("http://localhost/api/ingest/v2", {
        method: "POST",
        headers: ingestHeaders(),
        body: JSON.stringify({ schema_version: 2, node_id: "other-node", collected_at: 1_700_000_000, sections: {} }),
      }),
      env,
    );
    expect(wrongNode.status).toBe(403);

    const userJwtOnly = await worker.fetch(
      new Request("https://ops.example.com/api/ingest/v2", {
        method: "POST",
        headers: {
          "cf-access-jwt-assertion": "user.jwt.token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ schema_version: 2, node_id: "vps", collected_at: 1_700_000_000, sections: {} }),
      }),
      makeEnv({ LOCAL_DEV_BYPASS: undefined }),
    );
    expect(userJwtOnly.status).toBe(403);

    const huge = "x".repeat(300 * 1024);
    const tooBig = await worker.fetch(
      new Request("http://localhost/api/ingest/v2", {
        method: "POST",
        headers: ingestHeaders(),
        body: JSON.stringify({ schema_version: 2, node_id: "vps", pad: huge }),
      }),
      env,
    );
    expect(tooBig.status).toBe(413);
  });

  it("prunes 25h-old log lines while keeping 1h-old lines during cron", async () => {
    const now = 1_700_100_000;
    await cfEnv.DB.batch([
      cfEnv.DB.prepare("INSERT INTO log_lines (node_id, scope, unit, level, ts, msg) VALUES (?, ?, ?, ?, ?, ?)").bind(
        "vps",
        "vps",
        "systemd",
        "info",
        now - 25 * 3600,
        "old line",
      ),
      cfEnv.DB.prepare("INSERT INTO log_lines (node_id, scope, unit, level, ts, msg) VALUES (?, ?, ?, ?, ?, ?)").bind(
        "vps",
        "vps",
        "systemd",
        "warn",
        now - 3600,
        "recent line",
      ),
    ]);

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("ok", { status: 200 })),
    );
    try {
      await runScheduledTasks(makeEnv({ PROBE_TARGETS_JSON: "[]" }), now, false);
    } finally {
      vi.unstubAllGlobals();
    }

    const remaining = await cfEnv.DB.prepare("SELECT msg FROM log_lines").all<{ msg: string }>();
    expect(remaining.results?.map((r) => r.msg)).toEqual(["recent line"]);
  });
});
