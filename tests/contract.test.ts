import { describe, expect, expectTypeOf, it } from "vitest";
import {
  ACTION_RULES,
  type ActionIntent,
  type ActionKind,
  type ActionStatus,
  type AgentCommand,
  type AgentCommandResult,
  type AgentSnapshotV2,
  type BackupsInfo,
  type Health,
  type HostUser,
  type Job,
  type LogLine,
  type MuuviesUser,
  type NetworkInfo,
  type NodeDetail,
  type NodeSummary,
  type PendingUpdate,
  type Section,
  type SeedboxSnapshot,
  type SettingsView,
  type Summary,
  type Unit,
  type WgPeer,
} from "../src/contract/v2";

describe("v2 contract types and ACTION_RULES", () => {
  it("enforces destructive flags per action kind", () => {
    expect(ACTION_RULES["container.restart"].destructive).toBe(true);
    expect(ACTION_RULES["seedbox.blacklist_research"].destructive).toBe(true);
    expect(ACTION_RULES["backup.snapshot"].destructive).toBe(false);
    expect(ACTION_RULES["job.run"].destructive).toBe(false);
    expect(ACTION_RULES["seedbox.pause"].destructive).toBe(false);
    expect(ACTION_RULES["seedbox.resume"].destructive).toBe(false);
  });

  it("validates allowed target shapes and rejects traversal, whitespace, and vault targets", () => {
    const v1Hash = "a".repeat(40);
    const v2Hash = "0123456789abcdef".repeat(4);

    expect(ACTION_RULES["container.restart"].targetPattern.test("caddy-proxy")).toBe(true);
    expect(ACTION_RULES["container.restart"].targetPattern.test("../etc")).toBe(false);
    expect(ACTION_RULES["container.restart"].targetPattern.test("a b")).toBe(false);
    expect(ACTION_RULES["container.restart"].targetPattern.test("media;rm")).toBe(false);

    expect(ACTION_RULES["job.run"].targetPattern.test("health-check-all")).toBe(true);
    expect(ACTION_RULES["job.run"].targetPattern.test("db-integrity")).toBe(true);
    expect(ACTION_RULES["job.run"].targetPattern.test("../etc")).toBe(false);
    expect(ACTION_RULES["job.run"].targetPattern.test("a b")).toBe(false);

    expect(ACTION_RULES["backup.snapshot"].targetPattern.test("restic-vps")).toBe(true);
    expect(ACTION_RULES["backup.snapshot"].targetPattern.test("other")).toBe(false);

    expect(ACTION_RULES["seedbox.pause"].targetPattern.test(v1Hash)).toBe(true);
    expect(ACTION_RULES["seedbox.pause"].targetPattern.test(v2Hash)).toBe(true);
    expect(ACTION_RULES["seedbox.pause"].targetPattern.test("all")).toBe(false);
    expect(ACTION_RULES["seedbox.resume"].targetPattern.test(v1Hash)).toBe(true);
    expect(ACTION_RULES["seedbox.resume"].targetPattern.test("A".repeat(40))).toBe(false);

    expect(ACTION_RULES["seedbox.blacklist_research"].targetPattern.test("radarr:42")).toBe(true);
    expect(ACTION_RULES["seedbox.blacklist_research"].targetPattern.test("sonarr:123")).toBe(true);
    expect(ACTION_RULES["seedbox.blacklist_research"].targetPattern.test("whisparr:5")).toBe(false);
    expect(ACTION_RULES["seedbox.blacklist_research"].targetPattern.test("radarr:")).toBe(false);
  });

  it("includes the target in every action summary", () => {
    const kinds = Object.keys(ACTION_RULES) as ActionKind[];
    for (const kind of kinds) {
      expect(ACTION_RULES[kind].summary("x")).toContain("x");
    }
  });

  it("exposes expected contract shapes at the type level", () => {
    expectTypeOf<Health>().toEqualTypeOf<"ok" | "warn" | "fail" | "unknown">();
    expectTypeOf<Section<Unit[]>>().toHaveProperty("available").toBeBoolean();
    expectTypeOf<NodeDetail>().toMatchTypeOf<NodeSummary>();
    expectTypeOf<Summary["status"]>().toEqualTypeOf<{ up: number; total: number }>();
    expectTypeOf<WgPeer>().not.toHaveProperty("publicKey");
    expectTypeOf<NetworkInfo["fail2ban"]>().toBeArray();
    expectTypeOf<SeedboxSnapshot["queue"]>().toBeArray();
    expectTypeOf<BackupsInfo["restic"]>().toBeArray();
    expectTypeOf<Job["kind"]>().toEqualTypeOf<"cron" | "systemd-timer" | "healthcheck">();
    expectTypeOf<PendingUpdate["kind"]>().toEqualTypeOf<"security" | "package" | "container" | "runtime">();
    expectTypeOf<LogLine["level"]>().toEqualTypeOf<"debug" | "info" | "warn" | "error">();
    expectTypeOf<HostUser["keyFingerprints"]>().toEqualTypeOf<string[]>();
    expectTypeOf<MuuviesUser["role"]>().toEqualTypeOf<"admin" | "user">();
    expectTypeOf<SettingsView["alerting"]>().toEqualTypeOf<{ healthchecks: boolean; webhookConfigured: boolean }>();
    expectTypeOf<ActionIntent["destructive"]>().toBeBoolean();
    expectTypeOf<ActionStatus["status"]>().toEqualTypeOf<"queued" | "claimed" | "succeeded" | "failed" | "expired">();
    expectTypeOf<AgentSnapshotV2["schema_version"]>().toEqualTypeOf<2>();
    expectTypeOf<AgentCommand["kind"]>().toEqualTypeOf<ActionKind>();
    expectTypeOf<AgentCommandResult["ok"]>().toBeBoolean();
  });
});
