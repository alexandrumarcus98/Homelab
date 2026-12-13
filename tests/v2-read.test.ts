import { env as cfEnv } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { clearIsolateCaches } from "../src/api";
import type { BackupsInfo, Job, NodeDetail, Section, SettingsView, Summary, Unit } from "../src/contract/v2";
import worker from "../src/index";
import type { Env } from "../src/types";

function makeEnv(overrides: Partial<Env> = {}): Env {
  return {
    DB: cfEnv.DB,
    ASSETS: { fetch: async () => new Response("ok") } as unknown as Fetcher,
    CF_ACCESS_TEAM_DOMAIN: "team.cloudflareaccess.com",
    CF_ACCESS_AUD: "user-aud",
    CF_INGEST_ACCESS_AUD: "ingest-aud",
    INGEST_BEARER_TOKEN: "agent-secret-token",
    LOCAL_DEV_BYPASS: "true",
    PRIMARY_NODE_ID: "vps",
    NODES_JSON: JSON.stringify([
      { id: "vps", label: "VPS", kind: "vps", scopes: ["vps"], source: { heartbeat: "vps" } },
      { id: "seedbox", label: "Seedbox", kind: "seedbox", scopes: ["seedbox"], source: { probe: "media" } },
      { id: "site", label: "Site", kind: "site", scopes: ["site"], source: { probe: "site" } },
      { id: "probe-eu", label: "Probe EU", kind: "probe", scopes: ["vps"], source: { heartbeat: "probe-eu" } },
    ]),
    SCOPES_JSON: JSON.stringify([
      { id: "site", label: "Site" },
      { id: "media", label: "Media" },
      { id: "seedbox", label: "Seedbox" },
      { id: "vps", label: "VPS" },
    ]),
    PROBE_TARGETS_JSON: JSON.stringify([
      { id: "site", label: "Site", url: "https://example.com" },
      { id: "media", label: "Media", url: "https://media.example.com/health" },
    ]),
    MUUVIES_URL: "https://media.example.com",
    ...overrides,
  };
}

beforeEach(async () => {
  clearIsolateCaches();
  await cfEnv.DB.batch([
    cfEnv.DB.prepare("DELETE FROM ops_snapshots"),
    cfEnv.DB.prepare("DELETE FROM log_lines"),
    cfEnv.DB.prepare("DELETE FROM probe_samples"),
    cfEnv.DB.prepare("DELETE FROM vps_snapshots"),
    cfEnv.DB.prepare("DELETE FROM incidents"),
    cfEnv.DB.prepare("DELETE FROM cache_kv"),
  ]);
});

describe("GET /api/v2/* read endpoints", () => {
  it("returns available:false no_agent when no ops_snapshots rows exist", async () => {
    const res = await worker.fetch(new Request("http://localhost/api/v2/containers"), makeEnv());
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as Section<Unit[]>;
    expect(body).toEqual({
      available: false,
      updatedAt: null,
      data: null,
      reason: "no_agent",
    });
  });

  it("marks a 16-minute-old snapshot stale based on received_at even if collected_at is in the future", async () => {
    const now = Math.floor(Date.now() / 1000);
    const staleReceivedAt = now - 16 * 60;
    const futureCollectedAt = now + 3600;
    const sampleUnits: Unit[] = [
      {
        id: "docker:web",
        name: "web",
        nodeId: "vps",
        scope: "site",
        runtime: "docker",
        state: "running",
        health: "ok",
        cpuPct: 2,
        memBytes: 1024,
        uptimeSec: 600,
        restarts: 0,
        image: "nginx:alpine",
        bindings: ["127.0.0.1:8080"],
        aux: false,
        actions: ["container.restart"],
      },
    ];
    await cfEnv.DB.prepare(
      "INSERT INTO ops_snapshots (node_id, section, payload_json, collected_at, received_at) VALUES (?, ?, ?, ?, ?)",
    )
      .bind("vps", "units", JSON.stringify(sampleUnits), futureCollectedAt, staleReceivedAt)
      .run();

    const res = await worker.fetch(new Request("http://localhost/api/v2/containers"), makeEnv());
    const body = (await res.json()) as Section<Unit[]>;
    expect(body.available).toBe(false);
    expect(body.reason).toBe("stale");
    expect(body.updatedAt).toBe(staleReceivedAt);
    expect(body.data).toHaveLength(1);
    expect(body.data?.[0].name).toBe("web");
  });

  it("computes status 3/4 when one of four nodes has a 40-minute-old heartbeat", async () => {
    const now = Math.floor(Date.now() / 1000);
    await cfEnv.DB.batch([
      cfEnv.DB.prepare(
        "INSERT INTO vps_snapshots (node_id, hostname, status, disk_pct, mem_avail_mb, mem_total_mb, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      ).bind("vps", "vps-01", "OK", 42, 4096, 8192, now - 60),
      cfEnv.DB.prepare("INSERT INTO vps_snapshots (node_id, hostname, status, created_at) VALUES (?, ?, ?, ?)").bind(
        "probe-eu",
        "probe-01",
        "OK",
        now - 40 * 60,
      ),
      cfEnv.DB.prepare(
        "INSERT INTO probe_samples (target, ok, status_code, latency_ms, checked_at) VALUES (?, ?, ?, ?, ?)",
      ).bind("site", 1, 200, 24, now - 60),
      cfEnv.DB.prepare(
        "INSERT INTO probe_samples (target, ok, status_code, latency_ms, checked_at) VALUES (?, ?, ?, ?, ?)",
      ).bind("media", 1, 200, 40, now - 60),
    ]);

    const res = await worker.fetch(new Request("http://localhost/api/v2/summary"), makeEnv());
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const summary = (await res.json()) as Summary;
    expect(summary.status).toEqual({ up: 3, total: 4 });
    expect(summary.links.muuviesUrl).toBe("https://media.example.com");
    expect(summary.scopes).toHaveLength(4);
  });

  it("returns 404 for unknown node detail and returns meters/actions for known node", async () => {
    const now = Math.floor(Date.now() / 1000);
    await cfEnv.DB.batch([
      cfEnv.DB.prepare(
        "INSERT INTO vps_snapshots (node_id, hostname, status, disk_pct, mem_avail_mb, mem_total_mb, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      ).bind("vps", "vps-01", "OK", 55, 2048, 8192, now - 30),
      cfEnv.DB.prepare(
        "INSERT INTO ops_snapshots (node_id, section, payload_json, collected_at, received_at) VALUES (?, ?, ?, ?, ?)",
      ).bind(
        "vps",
        "units",
        JSON.stringify([
          {
            id: "docker:app",
            name: "app",
            nodeId: "vps",
            scope: "media",
            runtime: "docker",
            state: "running",
            health: "ok",
            cpuPct: 3,
            memBytes: 128_000_000,
            uptimeSec: 100,
            restarts: 0,
            image: "app:latest",
            bindings: [],
            aux: false,
            actions: ["container.restart"],
          },
        ]),
        now - 30,
        now - 30,
      ),
    ]);

    const missing = await worker.fetch(new Request("http://localhost/api/v2/nodes/nope"), makeEnv());
    expect(missing.status).toBe(404);

    const found = await worker.fetch(new Request("http://localhost/api/v2/nodes/vps"), makeEnv());
    expect(found.status).toBe(200);
    const detail = (await found.json()) as NodeDetail;
    expect(detail.id).toBe("vps");
    expect(detail.meters.some((m) => m.key === "disk" && m.value === 55)).toBe(true);
    expect(detail.actions).toEqual([{ kind: "container.restart", target: "app", label: "Restart app" }]);
  });

  it("appends D1 store on /backups, Healthchecks on /jobs, and exposes read-only /settings", async () => {
    const now = Math.floor(Date.now() / 1000);
    await cfEnv.DB.batch([
      cfEnv.DB.prepare(
        "INSERT INTO ops_snapshots (node_id, section, payload_json, collected_at, received_at) VALUES (?, ?, ?, ?, ?)",
      ).bind("vps", "backups", JSON.stringify({ restic: [], databases: [] }), now - 30, now - 30),
      cfEnv.DB.prepare("INSERT INTO cache_kv (key, value_json, updated_at) VALUES (?, ?, ?)").bind(
        "healthchecks",
        JSON.stringify([
          {
            name: "Nightly backup",
            slug: "nightly",
            status: "up",
            lastPing: null,
            nextPing: null,
            nPings: 5,
            graceSec: 3600,
          },
        ]),
        now - 30,
      ),
    ]);

    const backupsRes = await worker.fetch(new Request("http://localhost/api/v2/backups"), makeEnv());
    const backups = (await backupsRes.json()) as Section<BackupsInfo>;
    expect(backups.data?.databases.some((d) => d.engine === "d1")).toBe(true);

    const jobsRes = await worker.fetch(new Request("http://localhost/api/v2/jobs"), makeEnv());
    const jobs = (await jobsRes.json()) as Section<Job[]>;
    expect(jobs.data?.some((j) => j.kind === "healthcheck" && j.runnable === false)).toBe(true);

    const settingsRes = await worker.fetch(
      new Request("http://localhost/api/v2/settings"),
      makeEnv({ TLS_WARN_DAYS: "21", ALERT_WEBHOOK_CONFIGURED: "true" }),
    );
    const settings = (await settingsRes.json()) as SettingsView;
    expect(settings.policy.tlsWarnDays).toBe(21);
    expect(settings.alerting.webhookConfigured).toBe(true);
  });

  it("rejects unauthenticated requests when Access JWT is missing with SESSION_EXPIRED code", async () => {
    const res = await worker.fetch(
      new Request("https://ops.example.com/api/v2/summary"),
      makeEnv({ LOCAL_DEV_BYPASS: undefined }),
    );
    expect(res.status).toBe(403);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ error: "Forbidden", code: "SESSION_EXPIRED" });
  });

  it("serves network, seedbox, updates, unknown v2 404, and 405 on POST to read routes", async () => {
    const env = makeEnv();
    for (const path of ["/api/v2/network", "/api/v2/seedbox", "/api/v2/updates"]) {
      const res = await worker.fetch(new Request(`http://localhost${path}`), env);
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
    }

    const notFound = await worker.fetch(new Request("http://localhost/api/v2/does-not-exist"), env);
    expect(notFound.status).toBe(404);

    const methodNotAllowed = await worker.fetch(
      new Request("http://localhost/api/v2/summary", { method: "POST" }),
      env,
    );
    expect(methodNotAllowed.status).toBe(405);
  });
});
