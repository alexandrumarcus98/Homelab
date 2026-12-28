import { env as cfEnv } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { handleIngestLogs } from "../src/agent/logs";
import type { Env } from "../src/types";

const DAY_START = Math.floor(Date.UTC(2026, 11, 28) / 1000);
const NOW = DAY_START + 12 * 3600;

const env = {
  DB: cfEnv.DB,
  PRIMARY_NODE_ID: "vps",
  SCOPES_JSON: JSON.stringify([{ id: "vps", label: "VPS" }]),
} as unknown as Env;

/** Makes the table look like `count` lines were saved since `firstTs`, without inserting them all. */
async function seedSavedLines(count: number, firstTs: number): Promise<void> {
  const insert =
    "INSERT INTO log_lines (id, node_id, scope, unit, level, ts, msg) VALUES (?, 'vps', 'vps', 'seed', 'info', ?, 'seed')";
  const base =
    ((await cfEnv.DB.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'log_lines'").first<number>("seq")) ?? 0) +
    1;
  await cfEnv.DB.prepare(insert).bind(base, firstTs).run();
  if (count > 1)
    await cfEnv.DB.prepare(insert)
      .bind(base + count - 1, firstTs + 1)
      .run();
}

async function send(...levels: string[]): Promise<void> {
  const lines = levels.map((level, i) => ({ ts: NOW, scope: "vps", unit: "app", level, msg: `${level}-${i}` }));
  const res = await handleIngestLogs({ node_id: "vps", lines }, env, NOW);
  expect(res.status).toBe(204);
}

async function saved(unit: string): Promise<string[]> {
  const rows = await cfEnv.DB.prepare("SELECT msg FROM log_lines WHERE unit = ? ORDER BY id")
    .bind(unit)
    .all<{ msg: string }>();
  return rows.results.map((r) => r.msg);
}

beforeEach(async () => {
  await cfEnv.DB.prepare("DELETE FROM log_lines").run();
});

describe("daily log limit", () => {
  it("saves every level below the limit", async () => {
    await seedSavedLines(9_000, DAY_START + 60);
    await send("info", "debug", "warn", "error");
    expect(await saved("app")).toEqual(["info-0", "debug-1", "warn-2", "error-3"]);
    expect(await saved("log-limit")).toEqual([]);
  });

  it("keeps only warnings and errors after 10,000 lines", async () => {
    await seedSavedLines(10_000, DAY_START + 60);
    await send("info", "warn", "debug", "error");
    expect(await saved("app")).toEqual(["warn-1", "error-3"]);
  });

  it("applies the limit in the middle of a batch and writes one note", async () => {
    await seedSavedLines(9_998, DAY_START + 60);
    await send("info", "info", "info", "error");
    await send("info");
    expect(await saved("app")).toEqual(["info-0", "info-1", "error-3"]);
    expect(await saved("log-limit")).toHaveLength(1);
  });

  it("stops saving everything after 15,000 lines and writes one note", async () => {
    await seedSavedLines(14_999, DAY_START + 60);
    await send("error", "error", "warn");
    await send("error");
    expect(await saved("app")).toEqual(["error-0"]);
    expect(await saved("log-limit")).toHaveLength(1);
  });

  it("starts again at midnight UTC", async () => {
    await seedSavedLines(20_000, DAY_START - 3600);
    await send("info");
    expect(await saved("app")).toEqual(["info-0"]);
  });
});
