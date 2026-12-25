import { expect, it } from "vitest";
import { NextRequest } from "next/server";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { NAV_GROUPS, SETTINGS_ITEM } from "@/components/navigation/nav-items";
import { config, proxy } from "@/proxy";

function visit(path: string, cookie?: string) {
  return proxy(
    new NextRequest(`https://example.test${path}`, {
      headers: cookie ? { Cookie: cookie } : {},
    }),
  );
}

it.each(["/login", "/register"])(
  "keeps %s reachable with revoked or pre-migration cookies",
  async (path) => {
    const response = await visit(path, "session=revoked; authjs.session-token=revoked");
    expect(response.headers.get("location")).toBeNull();
    expect(response.status).toBe(200);
  },
);

it("treats a chunked Auth.js session as signed in", async () => {
  const response = await visit("/notes", "__Secure-authjs.session-token.0=part");
  expect(response.headers.get("location")).toBeNull();
});

it("ignores unrelated and empty cookies", async () => {
  const response = await visit("/notes/my-note?mode=read", "session=; authjs.csrf-token=abc");
  const location = new URL(response.headers.get("location") ?? "");
  expect(location.origin).toBe("https://example.test");
  expect(location.pathname).toBe("/login");
  expect(location.searchParams.get("next")).toBe("/notes/my-note?mode=read");
});

it("answers signed-out API calls with 401 JSON instead of the login page", async () => {
  const response = await visit("/api/notes");
  expect(response.status).toBe(401);
  await expect(response.json()).resolves.toEqual({ error: "Unauthorized" });
});

it.each([...new Set([...NAV_GROUPS.flatMap((group) => group.items), SETTINGS_ITEM].map((item) => item.href))])(
  "sends signed-out visitors from %s to sign in",
  async (url) => {
    expect(unstable_doesMiddlewareMatch({ config, nextConfig: {}, url })).toBe(true);
    const response = await visit(url);
    expect(new URL(response.headers.get("location") ?? "").pathname).toBe("/login");
  },
);

it("leaves the emailed change password link open to signed-out visitors", () => {
  expect(unstable_doesMiddlewareMatch({ config, nextConfig: {}, url: "/change-password?token=t" })).toBe(false);
});
