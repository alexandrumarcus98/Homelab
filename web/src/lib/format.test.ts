import { describe, expect, it } from "vitest";
import { fmtAgeMin, fmtBytes, maskEmail } from "./format";

describe("web/src/lib/format", () => {
  it("formats age minutes across sub-minute, minute, hour, and day ranges", () => {
    expect(fmtAgeMin(Number.NaN)).toBe("just now");
    expect(fmtAgeMin(0)).toBe("just now");
    expect(fmtAgeMin(0.9)).toBe("just now");
    expect(fmtAgeMin(1)).toBe("1m ago");
    expect(fmtAgeMin(42.4)).toBe("42m ago");
    expect(fmtAgeMin(90)).toBe("1.5h ago");
    expect(fmtAgeMin(120)).toBe("2h ago");
    expect(fmtAgeMin(12 * 60)).toBe("12h ago");
    expect(fmtAgeMin(48 * 60)).toBe("2d ago");
  });

  it("formats byte sizes cleanly", () => {
    expect(fmtBytes(0)).toBe("0 B");
    expect(fmtBytes(-10)).toBe("0 B");
    expect(fmtBytes(Number.NaN)).toBe("0 B");
    expect(fmtBytes(512)).toBe("512 B");
    expect(fmtBytes(1536)).toBe("1.5 KB");
    expect(fmtBytes(5 * 1024 * 1024)).toBe("5.0 MB");
    expect(fmtBytes(2.5 * 1024 ** 3)).toBe("2.5 GB");
  });

  it("masks email addresses preserving first chars and TLD", () => {
    expect(maskEmail("alex@example.com")).toBe("a***@e***.com");
  });
});
