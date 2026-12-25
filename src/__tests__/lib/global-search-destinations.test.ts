import { globSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { NAV_GROUPS, SETTINGS_ITEM } from "@/components/navigation/nav-items";
import { OPEN_LINKS } from "@/lib/global-search/open-links";
import { isGlobalSearchRoute } from "@/lib/global-search/routes";
import { DESTINATIONS, matchDestinations } from "@/lib/global-search/destinations";

it.each([
  ["what's due this week", "calendar"],
  ["passwrod", "settings-password"],
  ["assignmnets", "coursework"],
  ["delete my account", "settings-delete-account"],
  ["dark mode", "settings-theme"],
  ["log out", "settings-sign-out"],
  ["past papers", "study-map-exams"],
  ["put my deadlines in google calendar", "calendar-subscribe"],
  ["pomodoro", "focus"],
  ["canvas", "settings-canvas"],
  ["setings", "settings"],
])("finds the page for %s", (query, id) => {
  expect(matchDestinations(query)[0]?.id).toBe(id);
});

it("matches the translated page name and leaves unrelated text alone", () => {
  expect(matchDestinations("kalendar", (key) => (key === "Calendar" ? "Kalender" : key))[0]?.id).toBe("calendar");
  expect(matchDestinations("best pizza in galway")).toEqual([]);
});

it("has one entry for every page, link and settings row", () => {
  const hrefs = DESTINATIONS.flatMap(({ href }) => href ?? []);
  expect(new Set(hrefs).size).toBe(hrefs.length);
  expect(new Set(DESTINATIONS.map(({ id }) => id)).size).toBe(DESTINATIONS.length);

  const pages = globSync("src/app/**/page.tsx")
    .map((file) => `/${file.replace(/^src\/app\/|\/?page\.tsx$/g, "")}`)
    .filter((route) => isGlobalSearchRoute(route) && !route.includes("["));
  const links = Object.entries(OPEN_LINKS).flatMap(([page, names]) => names.map((name) => `/${page}?open=${name}`));
  const menu = [...NAV_GROUPS.flatMap(({ items }) => items), SETTINGS_ITEM].map(({ href }) => href);
  expect(hrefs).toEqual(expect.arrayContaining([...pages, ...links, ...menu]));
});

it("lists every heading and field on the settings page", () => {
  const listed = new Set(DESTINATIONS.map(({ title }) => title));
  const inside: Record<string, string> = {
    "Last name": "First name",
    "Connect Canvas Account": "Canvas",
    "Enable Canvas access in AI chat": "Canvas In Chat",
  };
  const source = globSync("src/components/settings/*.tsx").map((file) => readFileSync(file, "utf8")).join("\n");
  // headings with their own id belong to a step that only shows part way through an import
  const shown = [...source.matchAll(/<(?:h3|label|Headless\.Label)(?![^>]*id=)[^>]*>\s*\{t\("([^"]+)"\)\}/g)].map((match) => match[1]);
  expect(shown.length).toBeGreaterThan(8);
  expect(shown.filter((label) => !listed.has(inside[label] ?? label))).toEqual([]);
});
