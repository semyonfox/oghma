import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { request, type APIRequestContext, type APIResponse } from "@playwright/test";
import { z, type ZodType } from "zod";
import { startFixtures } from "./fixtures.ts";
import { assertDisposableDatabaseUrl } from "../lib/safety.ts";

export class CheckFailure extends Error {}

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new CheckFailure(`Set ${name}`);
  return value;
}

export async function status(response: APIResponse, expected = 200) {
  const actual = response.status();
  await response.dispose();
  if (actual !== expected) throw new CheckFailure(`HTTP ${actual}, expected ${expected}`);
}

export async function readJson<T>(response: APIResponse, schema: ZodType<T>): Promise<T> {
  try {
    if (!response.ok()) throw new CheckFailure(`HTTP ${response.status()}`);
    const result = schema.safeParse(await response.json());
    if (!result.success) throw new CheckFailure("Unexpected API response shape");
    return result.data;
  } finally {
    await response.dispose();
  }
}

export async function waitFor<T>(check: () => Promise<T | undefined>, timeout = 60_000): Promise<T> {
  const deadline = Date.now() + timeout;
  do {
    const value = await check();
    if (value !== undefined) return value;
    await delay(500);
  } while (Date.now() < deadline);
  throw new CheckFailure("Timed out waiting for the expected state");
}

const account = z.object({
  user: z.object({ user_id: z.uuid(), email: z.string(), emailVerified: z.literal(true) }),
});

export async function signedInUser(api: APIRequestContext, email: string) {
  const { user } = await readJson(await api.get("/api/auth/me"), account);
  if (user.email.toLowerCase() !== email.toLowerCase()) {
    throw new CheckFailure("The authenticated account does not match the test account");
  }
  return user.user_id;
}

export async function login(api: APIRequestContext, email: string, password: string) {
  await status(await api.post("/api/auth/login", { data: { email, password } }));
  return signedInUser(api, email);
}

function managedProcess(args: string[], env: NodeJS.ProcessEnv) {
  const child = spawn(process.execPath, args, { env, stdio: ["ignore", "pipe", "pipe"] });
  const output: Buffer[] = [];
  child.stdout.on("data", (chunk: Buffer) => output.push(chunk));
  child.stderr.on("data", (chunk: Buffer) => output.push(chunk));
  const closed = new Promise<void>((resolve) => child.once("close", () => resolve()));
  let failedToStart = false;
  child.on("error", () => { failedToStart = true; });
  return {
    active: () => !failedToStart && child.exitCode === null && child.signalCode === null,
    output: () => Buffer.concat(output).toString(),
    async stop() {
      child.kill("SIGTERM");
      const kill = setTimeout(() => child.kill("SIGKILL"), 5_000);
      try {
        await closed;
      } finally {
        clearTimeout(kill);
      }
    },
  };
}

function checkLocalServices() {
  assertDisposableDatabaseUrl(process.env.DATABASE_URL);
  for (const key of ["DATABASE_URL", "STORAGE_ENDPOINT", "QDRANT_URL", "LLM_API_URL", "EMBEDDING_API_URL"]) {
    if (new URL(requireEnv(key)).hostname !== "127.0.0.1") {
      throw new CheckFailure(`${key} must point to the disposable loopback stack`);
    }
  }
  if (process.env.REDIS_HOST !== "127.0.0.1") throw new CheckFailure("REDIS_HOST must be 127.0.0.1");
}

export async function startLocal() {
  checkLocalServices();
  if (!existsSync(".next/standalone/server.js")) {
    throw new CheckFailure("Build the standalone e2e app first. See the launch checklist");
  }
  const fixtures = await startFixtures();
  const port = process.env.E2E_WEB_PORT ?? "3310";
  const baseURL = `http://127.0.0.1:${port}`;
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: "production",
    HOSTNAME: "127.0.0.1",
    PORT: port,
    NEXT_PUBLIC_APP_URL: baseURL,
    APP_BASE_URL: baseURL,
    NEXTAUTH_URL: baseURL,
    CORS_ORIGINS: baseURL,
    QUEUE_PROVIDER: "bullmq",
    CANVAS_CONTENT_IMPORT: "on",
    EMAIL_PROVIDER: "resend",
    RESEND_API_KEY: "disposable-resend-key",
    EMAIL_FROM: "noreply@example.test",
    E2E_LAUNCH_FIXTURE_ORIGIN: fixtures.origin,
  };
  const preload = ["--import", "./scripts/e2e/launch/preload.mjs"];
  const app = managedProcess([...preload, ".next/standalone/server.js"], env);
  const worker = managedProcess([
    ...preload, "--import", "tsx", "--import", "./src/lib/monitoring/worker.ts", "src/lib/canvas/worker-entry.ts",
  ], env);
  const stop = async () => {
    await Promise.all([app.stop(), worker.stop()]);
    await new Promise<void>((resolve) => fixtures.server.close(() => resolve()));
  };

  try {
    await waitFor(async () => {
      if (!app.active() || !worker.active()) throw new CheckFailure("App or worker exited at startup");
      if (!app.output().includes("Ready in") || !worker.output().includes("worker started")) return;
      const health = await fetch(`${baseURL}/api/health?readiness=chat`, { signal: AbortSignal.timeout(2_000) })
        .catch(() => undefined);
      await health?.body?.cancel();
      if (health?.ok) return true;
    }, 30_000);
  } catch (error) {
    await stop();
    throw error;
  }

  return { baseURL, fixtures, stop, app, worker };
}

export function targetURL(): string | undefined {
  const value = process.env.LAUNCH_BASE_URL;
  if (!value) return undefined;
  const url = new URL(value);
  if (url.protocol !== "https:" || url.href !== `${url.origin}/`) {
    throw new CheckFailure("LAUNCH_BASE_URL must be an HTTPS origin");
  }
  return url.origin;
}

export function newApi(baseURL: string) {
  return request.newContext({
    baseURL,
    timeout: 15_000,
    maxRedirects: 0,
    extraHTTPHeaders: { origin: baseURL, "accept-language": "en" },
  });
}

export async function runCheck(run: (step: (name: string) => void) => Promise<void>) {
  let stage = "setup";
  try {
    await run((name) => {
      stage = name;
      console.log(`Checking ${name}`);
    });
  } catch (error) {
    // third-party errors can include credentials, response bodies or action links
    console.error(`${stage} failed${error instanceof CheckFailure ? `: ${error.message}` : ""}`);
    process.exitCode = 1;
  }
}
