#!/usr/bin/env node

// loads .env.mock (+ .env.mock.local) into process.env then runs the given command
// used to point `next dev` and the seed scripts at the disposable local stack

import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { loadEnvFiles } from "../e2e/lib/env.ts";
import { runCommandFromArgv } from "../e2e/lib/run-command.ts";

if (!existsSync(resolve(process.cwd(), ".env.mock"))) {
  console.error(
    "[mock] .env.mock not found. Copy it first:\n  cp .env.mock.example .env.mock",
  );
  process.exit(1);
}

// real shell env wins so one-off overrides still work
loadEnvFiles([".env.mock", ".env.mock.local"]);

runCommandFromArgv("scripts/dev/run-mock.ts");
