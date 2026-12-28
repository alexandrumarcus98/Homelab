import { describe, expect, it } from "vitest";
import { validateSection } from "../src/agent/sections";

describe("backups section: second copies", () => {
  it("keeps valid copies and drops malformed ones", () => {
    const out = validateSection("backups", {
      restic: [],
      databases: [],
      copies: [
        { name: "Object storage", lastSuccessAt: 1_767_323_045, maxAgeHours: 28, extra: "x" },
        { name: "Never ran", lastSuccessAt: null, maxAgeHours: "bad" },
        { lastSuccessAt: 1 },
        "nope",
      ],
    });
    expect(out).toMatchObject({
      copies: [
        { name: "Object storage", lastSuccessAt: 1_767_323_045, maxAgeHours: 28 },
        { name: "Never ran", lastSuccessAt: null, maxAgeHours: 28 },
      ],
    });
    expect(JSON.stringify(out)).not.toContain("extra");
  });

  it("accepts reports from an older agent that sends no copies", () => {
    expect(validateSection("backups", { restic: [], databases: [] })).toMatchObject({ copies: [] });
  });
});
