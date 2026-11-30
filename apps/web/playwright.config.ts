import { defineConfig } from "@playwright/test";
import { config } from "dotenv";
import path from "node:path";

config({ path: path.resolve(__dirname, "../../.env"), quiet: true });

// Runs against the live local stack (docker compose up -d): web :3070, api :4070.
export default defineConfig({
  testDir: "./e2e",
  globalSetup: "./e2e/global-setup.ts",
  workers: 1,
  retries: 0,
  timeout: 60_000,
  reporter: [["list"], ["json", { outputFile: "../../evidence/e2e/playwright-results.json" }]],
  use: { ignoreHTTPSErrors: true, baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3070", screenshot: "only-on-failure", trace: "off" },
  outputDir: "../../evidence/e2e/artifacts",
});
