#!/usr/bin/env node

import { loadE2EEnvFiles } from "./lib/env.ts";
import { runCommandFromArgv } from "./lib/run-command.ts";

loadE2EEnvFiles();

runCommandFromArgv("scripts/e2e/run-with-env.ts");
