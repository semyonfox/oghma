import { defineConfig } from "vitest/config";
import path from "path";

// the study-map worker tests claim the oldest pending job in app.study_jobs,
// so they run alone after every other file has cleaned up its own jobs
const studyMapWorkerTests = "tests/integration/study-map.test.ts";

export default defineConfig({
  test: {
    environment: "node",
    globals: true,
    testTimeout: 30_000,
    projects: [
      {
        extends: true,
        test: {
          name: "integration",
          include: ["tests/integration/**/*.test.{ts,js}"],
          exclude: [studyMapWorkerTests],
          sequence: { groupOrder: 0 },
        },
      },
      {
        extends: true,
        test: {
          name: "study-map-worker",
          include: [studyMapWorkerTests],
          sequence: { groupOrder: 1 },
        },
      },
    ],
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});
