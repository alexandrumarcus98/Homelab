import { env as cfEnv } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import type { HomeDeviceHistory, HomeDevicesSnapshot, HomeDevicesView, Section } from "../src/contract/v2";
import { pruneHomeDevicesStatements } from "../src/home/devices";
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
    HOME_BEARER_TOKEN: "home-secret-token",
    LOCAL_DEV_BYPASS: "true",
    PRIMARY_NODE_ID: "vps",
    ...overrides,
  };
}

function post(token: string, body: unknown, path = "/api/ingest/devices"): Request {
  return new Request(`http://localhost${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

const NOW = Math.floor(Date.now() / 1000);

beforeEach(async () => {
  await cfEnv.DB.batch([
    cfEnv.DB.prepare("DELETE FROM ops_snapshots"),
    cfEnv.DB.prepare("DELETE FROM home_devices"),
    cfEnv.DB.prepare("DELETE FROM home_device_presence"),
  ]);
});

describe("home devices ingest", () => {
  it("stores a sanitized snapshot and serves it on /api/v2/devices", async () => {
    const env = makeEnv();
    const res = await worker.fetch(
      post("home-secret-token", {
        schema_version: 1,
        collected_at: NOW,
        devices: [
          {
            id: "a1b2c3d4e5f6",
            name: "Living room TV",
            kind: "tv",
            vendor: "Samsung",
            online: true,
            last_seen: NOW,
            via: "arp",
          },
          { id: "A1B2C3D4E5F6", name: "duplicate id", kind: "tv", online: true },
          { id: "aa:bb:cc:dd:ee:ff", name: "raw mac must be refused", kind: "phone", online: true },
          {
            id: "0011223344556677",
            name: "Phone\u0000\n",
            kind: "toaster",
            online: false,
            last_seen: NOW - 100,
            via: "nope",
          },
        ],
      }),
      env,
    );
    expect(res.status).toBe(202);

    const read = await worker.fetch(new Request("http://localhost/api/v2/devices"), env);
    const section = (await read.json()) as Section<HomeDevicesSnapshot>;
    expect(section.available).toBe(true);
    const devices = section.data?.devices ?? [];
    expect(devices.map((d) => d.id)).toEqual(["a1b2c3d4e5f6", "0011223344556677"]);
    expect(devices[0]).toMatchObject({
      name: "Living room TV",
      kind: "tv",
      vendor: "Samsung",
      online: true,
      via: "arp",
    });
    expect(devices[1]).toMatchObject({ name: "Phone", kind: "unknown", online: false, via: "arp" });
  });

  it("marks the section stale after 10 minutes without a report", async () => {
    await worker.fetch(post("home-secret-token", { schema_version: 1, devices: [] }), makeEnv());
    await cfEnv.DB.prepare("UPDATE ops_snapshots SET received_at = ? WHERE node_id = 'home'")
      .bind(NOW - 700)
      .run();
    const read = await worker.fetch(new Request("http://localhost/api/v2/devices"), makeEnv());
    const section = (await read.json()) as Section<HomeDevicesSnapshot>;
    expect(section.available).toBe(false);
    expect(section.reason).toBe("stale");
  });

  it("keeps the home token and the VPS agent token separate", async () => {
    const env = makeEnv();
    const withAgent = await worker.fetch(post("agent-secret-token", { schema_version: 1, devices: [] }), env);
    expect(withAgent.status).toBe(403);
    const homeOnV2 = await worker.fetch(
      post("home-secret-token", { schema_version: 2, node_id: "vps", sections: {} }, "/api/ingest/v2"),
      env,
    );
    expect(homeOnV2.status).toBe(403);
    const noToken = await worker.fetch(post("", { schema_version: 1, devices: [] }), env);
    expect(noToken.status).toBe(403);
  });

  it("rejects bad payloads and wrong methods", async () => {
    const env = makeEnv();
    expect((await worker.fetch(post("home-secret-token", { schema_version: 2, devices: [] }), env)).status).toBe(400);
    expect((await worker.fetch(post("home-secret-token", { schema_version: 1 }), env)).status).toBe(400);
    const get = await worker.fetch(
      new Request("http://localhost/api/ingest/devices", { headers: { Authorization: "Bearer home-secret-token" } }),
      env,
    );
    expect(get.status).toBe(405);
  });

  it("reports no_agent before anything was received", async () => {
    const read = await worker.fetch(new Request("http://localhost/api/v2/devices"), makeEnv());
    const section = (await read.json()) as Section<HomeDevicesSnapshot>;
    expect(section.available).toBe(false);
    expect(section.reason).toBe("no_agent");
  });
});

const TV = { id: "a1b2c3d4e5f6", name: "Living room TV", kind: "tv", online: true, last_seen: NOW, named: true };
const WASHER = { id: "0011223344556677", name: "Washer", kind: "appliance", online: false, last_seen: NOW - 7200 };

async function readView(env: Env): Promise<HomeDevicesView> {
  const res = await worker.fetch(new Request("http://localhost/api/v2/devices"), env);
  const section = (await res.json()) as Section<HomeDevicesView>;
  if (!section.data) {
    throw new Error("no data");
  }
  return section.data;
}

async function report(env: Env, devices: unknown[]): Promise<void> {
  const res = await worker.fetch(post("home-secret-token", { schema_version: 1, devices }), env);
  expect(res.status).toBe(202);
}

describe("home devices history", () => {
  it("treats the first report as the baseline and flags later arrivals as new", async () => {
    const env = makeEnv();
    await report(env, [TV, WASHER]);
    let view = await readView(env);
    expect(view.devices.map((d) => [d.id, d.isNew, d.firstSeenAt])).toEqual([
      [TV.id, false, null],
      [WASHER.id, false, null],
    ]);
    expect(view.devices[0].presence24h).toHaveLength(24);
    expect(view.devices[0].presence24h[23]).toBe(true);
    expect(view.devices[1].presence24h.some(Boolean)).toBe(false);

    const stranger = { id: "ffeeddccbbaa", name: "Unknown device ffee", kind: "unknown", online: true };
    await report(env, [TV, WASHER, stranger]);
    view = await readView(env);
    const added = view.devices.find((d) => d.id === stranger.id);
    expect(added).toMatchObject({ isNew: true, named: false });
    expect(added?.firstSeenAt).toBeGreaterThan(0);
    expect(view.devices.find((d) => d.id === TV.id)?.named).toBe(true);
  });

  it("sets each hour's presence bit once, however often the agent reports", async () => {
    const env = makeEnv();
    await report(env, [TV]);
    await report(env, [TV]);
    await report(env, [TV]);
    const rows = await cfEnv.DB.prepare("SELECT hours FROM home_device_presence WHERE device_id = ?")
      .bind(TV.id)
      .all<{ hours: number }>();
    const hour = Math.floor(NOW / 3600) % 24;
    expect(rows.results).toEqual([{ hours: 2 ** hour }]);
  });

  it("marks an offline device as usually online when it was up most of the week", async () => {
    const env = makeEnv();
    await report(env, [WASHER]);
    const today = Math.floor(NOW / 86400);
    const all = 2 ** 24 - 1;
    const rows = [1, 2, 3, 4, 5, 6, 7].map((back) =>
      cfEnv.DB.prepare("INSERT INTO home_device_presence (device_id, day, hours) VALUES (?, ?, ?)").bind(
        WASHER.id,
        today - back,
        all,
      ),
    );
    await cfEnv.DB.batch(rows);
    const view = await readView(env);
    expect(view.devices[0].usuallyOnline).toBe(true);

    await cfEnv.DB.prepare("UPDATE home_device_presence SET hours = 1 WHERE device_id = ?").bind(WASHER.id).run();
    expect((await readView(env)).devices[0].usuallyOnline).toBe(false);
  });

  it("serves 7 days of hourly history and 404s for unknown or malformed ids", async () => {
    const env = makeEnv();
    await report(env, [TV]);
    const res = await worker.fetch(new Request(`http://localhost/api/v2/devices/${TV.id}/history`), env);
    expect(res.status).toBe(200);
    const history = (await res.json()) as HomeDeviceHistory;
    expect(history.hours).toHaveLength(168);
    expect(history.hours[167]).toBe(true);
    expect(history.fromHour % 3600).toBe(0);

    const unknown = await worker.fetch(new Request("http://localhost/api/v2/devices/abcdefabcdef/history"), env);
    expect(unknown.status).toBe(404);
    const mac = await worker.fetch(new Request("http://localhost/api/v2/devices/aa:bb:cc:dd:ee:ff/history"), env);
    expect(mac.status).toBe(404);
  });

  it("prunes presence older than 8 days and devices gone for 90 days", async () => {
    const env = makeEnv();
    await report(env, [TV]);
    const today = Math.floor(NOW / 86400);
    await cfEnv.DB.batch([
      cfEnv.DB.prepare("INSERT INTO home_device_presence (device_id, day, hours) VALUES (?, ?, 1)").bind(
        TV.id,
        today - 20,
      ),
      cfEnv.DB.prepare("INSERT INTO home_devices (id, first_seen_at, last_seen_hour) VALUES ('deadbeefdead', 1, 1)"),
    ]);
    await cfEnv.DB.batch(pruneHomeDevicesStatements(cfEnv.DB, NOW));
    const days = await cfEnv.DB.prepare("SELECT day FROM home_device_presence").all<{ day: number }>();
    expect(days.results.map((r) => r.day)).toEqual([today]);
    const ids = await cfEnv.DB.prepare("SELECT id FROM home_devices").all<{ id: string }>();
    expect(ids.results.map((r) => r.id)).toEqual([TV.id]);
  });
});
