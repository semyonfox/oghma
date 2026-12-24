import { expect, it } from "vitest";
import { expandBusyCalendar, parseBusyCalendar } from "@/lib/planner/busy";

it("expands local recurrences across DST with omissions, moves and cancellations", () => {
  const event = (id: string, ...lines: string[]) => ["BEGIN:VEVENT", "UID:" + id, ...lines, "END:VEVENT"];
  const calendar = [
    "BEGIN:VCALENDAR", "VERSION:2.0",
    ...event("repeat", "DTSTART;TZID=Europe/Dublin:20260327T100000",
      "DTEND;TZID=Europe/Dublin:20260327T110000", "RRULE:FREQ=DAILY",
      "EXDATE;TZID=Europe/Dublin:20260328T100000"),
    ...event("repeat", "RECURRENCE-ID;TZID=Europe/Dublin:20260330T100000",
      "DTSTART:20260330T120000Z", "DTEND:20260330T123000Z"),
    ...event("repeat", "RECURRENCE-ID;TZID=Europe/Dublin:20260331T100000",
      "DTSTART:20260331T090000Z", "DTEND:20260331T100000Z", "STATUS:CANCELLED"),
    ...event("label", "DTSTART;VALUE=DATE:20260328", "DTEND;VALUE=DATE:20260329"),
    ...event("free", "DTSTART:20260327T170000Z", "DURATION:PT1H", "TRANSP:TRANSPARENT"),
    ...event("self@oghmanotes", "DTSTART:20260327T170000Z", "DURATION:PT1H"),
    "BEGIN:VEVENT", "DTSTART:20260331T160000", "DURATION:PT1H", "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
  const parsed = parseBusyCalendar(calendar, "Europe/Dublin");
  const busy = expandBusyCalendar(parsed, new Date("2026-03-27T10:30Z"), new Date("2026-04-01"));
  expect(busy).toEqual([
    { start: Date.parse("2026-03-27T10:00Z"), end: Date.parse("2026-03-27T11:00Z") },
    { start: Date.parse("2026-03-29T09:00Z"), end: Date.parse("2026-03-29T10:00Z") },
    { start: Date.parse("2026-03-30T12:00Z"), end: Date.parse("2026-03-30T12:30Z") },
    { start: Date.parse("2026-03-31T15:00Z"), end: Date.parse("2026-03-31T16:00Z") },
  ]);
});

it.each(["<html></html>", "BEGIN:VCALENDAR\nBEGIN:VEVENT\nEND:VCALENDAR"])(
  "rejects an unreadable feed instead of planning over unknown time", text => {
    expect(() => parseBusyCalendar(text, "UTC")).toThrow();
  },
);
