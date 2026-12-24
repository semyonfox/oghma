import { expect, it } from "vitest";
import { matchDestinations } from "@/lib/global-search/destinations";

it.each([
  ["what's due this week", "calendar"],
  ["passwrod", "settings-password"],
  ["assignmnets", "coursework"],
  ["delete my account", "settings-danger"],
  ["setings", "settings"],
])("finds the page for %s", (query, id) => {
  expect(matchDestinations(query)[0]?.id).toBe(id);
});

it("matches the translated page name and leaves unrelated text alone", () => {
  expect(matchDestinations("kalendar", (key) => (key === "Calendar" ? "Kalender" : key))[0]?.id).toBe("calendar");
  expect(matchDestinations("best pizza in galway")).toEqual([]);
});
