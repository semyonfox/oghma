import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";

// the ports in the example env files, with the name docker-compose.e2e.yml
// knows each one by
const DEFAULT_PORTS = {
  E2E_WEB_PORT: 3310,
  E2E_MOCK_PORT: 3311,
  E2E_PG_PORT: 55433,
  E2E_REDIS_PORT: 56380,
  E2E_QDRANT_PORT: 56333,
  E2E_QDRANT_GRPC_PORT: 56334,
  E2E_STORAGE_PORT: 59100,
  E2E_STORAGE_CONSOLE_PORT: 59101,
  E2E_SMTP_PORT: 58125,
  E2E_MAIL_PORT: 58180,
  E2E_FAKE_AI_PORT: 58181,
};

/**
 * Ports and compose project for a linked git worktree, or null in the main
 * clone and CI. Playwright reuses a server that is already listening, so on
 * shared ports one worktree would test another one's code.
 */
function worktreePorts(cwd: string) {
  // .git is a file in a linked worktree and a directory in the main clone
  if (!statSync(resolve(cwd, ".git"), { throwIfNoEntry: false })?.isFile()) return null;
  const slot = createHash("sha256").update(resolve(cwd)).digest().readUInt32BE() % 700;
  return {
    project: `oghmanotes-e2e-${slot}`,
    ports: Object.entries(DEFAULT_PORTS).map(
      ([name, from], index) => ({ name, from, to: 24000 + index * 700 + slot }),
    ),
  };
}

function parseEnvFile(path: string): Record<string, string> {
  const values: Record<string, string> = {};
  if (!existsSync(path)) return values;

  for (const rawLine of readFileSync(path, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    const match = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (!match) continue;

    const [, key, rawValue] = match;
    let value = rawValue.trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    values[key] = value;
  }

  return values;
}

/** Load env files in order, later files winning; the real shell env always wins. */
export function loadEnvFiles(
  names: readonly string[],
  cwd = process.cwd(),
): Record<string, string> {
  const loaded: Record<string, string> = {};
  for (const name of names) Object.assign(loaded, parseEnvFile(resolve(cwd, name)));

  const worktree = worktreePorts(cwd);
  if (worktree) {
    const moved = new Map(worktree.ports.map(({ from, to }) => [String(from), String(to)]));
    for (const [key, value] of Object.entries(loaded)) {
      loaded[key] = key.endsWith("_PORT")
        ? (moved.get(value) ?? value)
        : value.replace(
            /(127\.0\.0\.1|localhost):(\d+)/g,
            (match, host: string, port: string) => (moved.has(port) ? `${host}:${moved.get(port)}` : match),
          );
    }
    loaded.COMPOSE_PROJECT_NAME = worktree.project;
    for (const { name, to } of worktree.ports) loaded[name] = String(to);
  }

  for (const [key, value] of Object.entries(loaded)) {
    if (process.env[key] === undefined) process.env[key] = value;
  }

  return loaded;
}

export function loadE2EEnvFiles(cwd = process.cwd()): Record<string, string> {
  return loadEnvFiles([".env.e2e", ".env.e2e.local"], cwd);
}
