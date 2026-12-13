import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const SCRIPT = path.resolve(import.meta.dirname, "../scripts/privacy-scan.sh");
const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "privacy-scan-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("scripts/privacy-scan.sh", () => {
  it("exits 1 with file:line and never prints the matched secret", () => {
    const dir = makeTempDir();
    const patternsFile = path.join(dir, ".privacy-patterns");
    const targetFile = path.join(dir, "sample.txt");

    writeFileSync(patternsFile, "# comment\n\nsecret-host\n", "utf8");
    writeFileSync(targetFile, "clean line\nurl = secret-host.example\n", "utf8");

    const res = spawnSync("bash", [SCRIPT, targetFile], {
      env: { ...process.env, PRIVACY_PATTERNS: patternsFile },
      encoding: "utf8",
    });

    expect(res.status).toBe(1);
    expect(res.stdout).toContain(`${targetFile}:2`);
    expect(res.stdout).not.toContain("secret-host");
    expect(res.stderr).not.toContain("secret-host");
  });

  it("exits 0 with a warning when the patterns file is missing", () => {
    const dir = makeTempDir();
    const missing = path.join(dir, "does-not-exist");
    const targetFile = path.join(dir, "sample.txt");
    writeFileSync(targetFile, "anything\n", "utf8");

    const res = spawnSync("bash", [SCRIPT, targetFile], {
      env: { ...process.env, PRIVACY_PATTERNS: missing },
      encoding: "utf8",
    });

    expect(res.status).toBe(0);
    expect(res.stderr).toContain("patterns file not found");
  });

  it("exits 0 when scanned files are clean and skips pnpm-lock.yaml", () => {
    const dir = makeTempDir();
    const patternsFile = path.join(dir, ".privacy-patterns");
    const cleanFile = path.join(dir, "clean.txt");
    const lockFile = path.join(dir, "pnpm-lock.yaml");

    writeFileSync(patternsFile, "secret-host\n", "utf8");
    writeFileSync(cleanFile, "example.com 192.0.2.1\n", "utf8");
    writeFileSync(lockFile, "secret-host\n", "utf8");

    const res = spawnSync("bash", [SCRIPT, dir], {
      env: { ...process.env, PRIVACY_PATTERNS: patternsFile },
      encoding: "utf8",
    });

    expect(res.status).toBe(0);
    expect(res.stdout).toBe("");
  });

  it("scans staged files in --staged mode", () => {
    const dir = makeTempDir();
    const patternsFile = path.join(dir, ".privacy-patterns");
    const leaked = path.join(dir, "leaked.txt");

    spawnSync("git", ["init", "-q"], { cwd: dir });
    writeFileSync(patternsFile, "secret-host\n", "utf8");
    writeFileSync(leaked, "line1\nline2\nsecret-host\n", "utf8");
    spawnSync("git", ["add", "leaked.txt"], { cwd: dir });

    const res = spawnSync("bash", [SCRIPT, "--staged"], {
      cwd: dir,
      env: { ...process.env, PRIVACY_PATTERNS: patternsFile },
      encoding: "utf8",
    });

    expect(res.status).toBe(1);
    expect(res.stdout.trim()).toBe("leaked.txt:3");
    expect(res.stdout).not.toContain("secret-host");
  });
});
