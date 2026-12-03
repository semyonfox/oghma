import { defineConfig } from "vitest/config";
import path from "path";

export default defineConfig({
  test: {
    environment: "node",
    globals: true,
    include: ["tests/integration/**/*.test.{ts,js}"],
    testTimeout: 30_000,
    // every file shares one database, and the worker code under test claims
    // the oldest pending row across all users (study jobs, canvas dispatch,
    // reindex recovery) or runs DDL. files running side by side stole each
    // other's rows and deadlocked, so they run one at a time
    fileParallelism: false,
  },
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
});
