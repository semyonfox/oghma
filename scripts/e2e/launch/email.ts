import { randomUUID } from "node:crypto";
import { chromium, type Page } from "@playwright/test";
import { mailpitOrigin } from "./fixtures.ts";
import { CheckFailure, login, requireEnv, runCheck, signedInUser, startLocal, status, targetURL, waitFor } from "./runtime.ts";

function actionLink(value: string, baseURL: string, path: string): URL | undefined {
  const link = URL.parse(value);
  if (link?.origin === baseURL && link.pathname === path && /^[a-z0-9_-]{32,}$/i.test(link.searchParams.get("token") ?? "")) {
    return link;
  }
}

async function openEmailLink(page: Page, baseURL: string, path: string, email: string, local: boolean) {
  if (!local) {
    console.log("Open the link from the controlled inbox in the test browser");
    await page.waitForURL((url) => Boolean(actionLink(url.href, baseURL, path)), { timeout: 300_000 });
    return;
  }
  const link = await waitFor(async () => {
    const url = new URL("/view/latest.txt", mailpitOrigin);
    url.searchParams.set("query", `to:"${email}"`);
    const response = await fetch(url, { signal: AbortSignal.timeout(5_000), redirect: "error" });
    if (response.status === 404) {
      await response.body?.cancel();
      return;
    }
    if (!response.ok) throw new CheckFailure(`Mailpit HTTP ${response.status}`);
    const text = await response.text();
    return text.match(/https?:\/\/[^\s]+/g)?.map((value) => actionLink(value, baseURL, path)).find(Boolean);
  }, 30_000);
  await page.goto(link.href);
}

await runCheck(async (step) => {
  const remote = targetURL();
  const email = remote ? requireEnv("LAUNCH_EMAIL") : `launch-${randomUUID()}@example.test`;
  const local = remote ? undefined : await startLocal();
  const baseURL = remote ?? local?.baseURL;
  if (!baseURL) throw new CheckFailure("No launch target");

  const password = () => `E2e!${randomUUID()}Aa9`;
  const originalPassword = password();
  const verifiedPassword = password();
  const newPassword = password();
  const tokens: string[] = [];
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;

  try {
    browser = await chromium.launch({ headless: Boolean(local) });
    const context = await browser.newContext({
      baseURL,
      locale: "en-GB",
      extraHTTPHeaders: { origin: baseURL },
    });
    const page = await context.newPage();
    const api = page.request;

    step("registration");
    await status(await api.post("/api/auth/register", { data: { email, password: originalPassword }, maxRedirects: 0 }), 201);

    step("verification email and link");
    await openEmailLink(page, baseURL, "/verify-email", email, Boolean(local));
    const verifyToken = actionLink(page.url(), baseURL, "/verify-email")?.searchParams.get("token");
    if (!verifyToken) throw new CheckFailure("Verification action link is missing");
    tokens.push(verifyToken);
    await page.getByLabel("New password").fill(verifiedPassword);
    const verification = page.waitForResponse((response) =>
      new URL(response.url()).pathname === "/api/auth/verify-email" && response.request().method() === "POST");
    await page.getByRole("button", { name: "Verify email", exact: true }).click();
    if (!(await verification).ok()) throw new CheckFailure("Verification was rejected");
    const verifiedUser = await signedInUser(api, email);

    step("password reset email and link");
    await context.clearCookies();
    await status(await api.post("/api/auth/password-reset/request", { data: { email }, maxRedirects: 0 }));
    await openEmailLink(page, baseURL, "/reset-password", email, Boolean(local));
    const resetToken = actionLink(page.url(), baseURL, "/reset-password")?.searchParams.get("token");
    if (!resetToken) throw new CheckFailure("Password reset action link is missing");
    tokens.push(resetToken);
    await page.getByLabel("New Password", { exact: true }).fill(newPassword);
    await page.getByLabel("Confirm Password").fill(newPassword);
    const reset = page.waitForResponse((response) =>
      new URL(response.url()).pathname === "/api/auth/password-reset/verify" && response.request().method() === "POST");
    await page.getByRole("button", { name: "Reset Password", exact: true }).click();
    if (!(await reset).ok()) throw new CheckFailure("Password reset was rejected");

    step("sign-in with the new password");
    await context.clearCookies();
    await status(await api.post("/api/auth/login", { data: { email, password: verifiedPassword }, maxRedirects: 0 }), 401);
    if (await login(api, email, newPassword) !== verifiedUser) {
      throw new CheckFailure("Reset sign-in changed the authenticated account");
    }
  } finally {
    await Promise.all([browser?.close(), local?.stop()]);
    if (local && tokens.length) {
      for (const [name, output] of [["app", local.app.output()], ["worker", local.worker.output()]]) {
        if (tokens.some((token) => output.includes(token))) {
          throw new CheckFailure(`Verification or reset token leaked in ${name} logs`);
        }
      }
    }
  }
  if (local) console.log("PASS app and worker logs contain neither action token");
  console.log("PASS registration, verification, reset and sign-in with the new password");
});
