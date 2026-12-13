import path from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      {
        plugins: [
          cloudflareTest(async () => {
            const migrationsPath = path.join(__dirname, "migrations");
            const migrations = await readD1Migrations(migrationsPath);
            return {
              main: "./src/index.ts",
              miniflare: {
                compatibilityDate: "2026-11-14",
                d1Databases: ["DB"],
                bindings: { TEST_MIGRATIONS: migrations },
              },
            };
          }),
        ],
        test: {
          name: "worker",
          include: ["tests/**/*.test.ts"],
          exclude: ["tests/privacy-scan.test.ts"],
          setupFiles: ["./tests/apply-migrations.ts"],
        },
      },
      {
        test: {
          name: "node",
          environment: "node",
          include: ["tests/privacy-scan.test.ts"],
        },
      },
    ],
    coverage: {
      provider: "istanbul",
      include: ["src/**/*.ts", "azure-probe/src/**/*.js"],
      reporter: ["text", "json-summary"],
      thresholds: {
        statements: 83,
        branches: 66,
        functions: 87,
        lines: 85,
      },
    },
  },
});
