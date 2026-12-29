import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  testMatch: "*.spec.ts",
  workers: 1,
  reporter: "list",
  outputDir: "../../test-results/sheets",
  use: { baseURL: "http://127.0.0.1:3321", screenshot: "only-on-failure" },
  webServer: {
    command: "npx vite --config tests/sheets/vite.config.mts",
    cwd: "../..",
    url: "http://127.0.0.1:3321",
    reuseExistingServer: true,
  },
  projects: [
    { name: "chromium", use: { ...devices["Pixel 7"], channel: "chrome" } },
    { name: "webkit", use: { ...devices["iPhone 13"] } },
  ],
});
