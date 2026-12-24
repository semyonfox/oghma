import ical from "node-ical";
import { safeCanvasFetch } from "@/lib/canvas/safe-fetch";
import { decrypt } from "@/lib/crypto";
import { readBoundedBody } from "@/lib/http/bounded-body";
import type { Interval } from "./plan";

const maxBytes = 5 * 1024 * 1024;
const maxInstances = 20_000;

export function expandBusyCalendar(text: string, from: Date, to: Date, timezone: string): Interval[] {
  const source = text.trim().replace(/\r?\n[ \t]/g, "");
  if (!/^BEGIN:VCALENDAR\r?\n/i.test(source) || !/\nEND:VCALENDAR$/i.test(source)) {
    throw new Error("Invalid calendar");
  }
  // floating event times belong to the subscriber's zone, not the server's
  const localised = source.replace(/^BEGIN:VEVENT\r?\n[\s\S]*?^END:VEVENT/gim, event =>
    event.replace(/^(DTSTART|DTEND|RECURRENCE-ID|EXDATE)(?:;VALUE=DATE-TIME)?:(?=\d{8}T\d{6}(?:,|\r?$))/gim,
      `$1;TZID=${timezone}:`),
  );
  const calendar = ical.sync.parseICS(localised);
  if (!calendar.vcalendar) throw new Error("Invalid calendar");
  const busy: Interval[] = [];
  for (const event of Object.values(calendar)) {
    if (event?.type !== "VEVENT" || event.uid.endsWith("@oghmanotes") ||
        event.datetype === "date" || event.status === "CANCELLED") continue;
    if (!(event.start instanceof Date) || !Number.isFinite(event.start.getTime()) ||
        (event.end !== undefined && (!(event.end instanceof Date) || !(event.end >= event.start)))) {
      throw new Error("Invalid event time");
    }
    const instances = ical.expandRecurringEvent(event, {
      from, to, expandOngoing: true, excludeExdates: true, includeOverrides: true, maxIterations: 10_000,
    });
    for (const instance of instances) {
      if (instance.isFullDay || instance.event.status === "CANCELLED" ||
          (instance.event.transparency ?? event.transparency) === "TRANSPARENT") continue;
      const start = instance.start.getTime();
      const end = instance.end.getTime();
      if (end > start && end > from.getTime() && start < to.getTime()) busy.push({ start, end });
      if (busy.length > maxInstances) throw new Error("Calendar is too large");
    }
  }
  return busy.sort((a, b) => a.start - b.start);
}

export async function readBusyCalendar(
  encrypted: string, userId: string, from: Date, to: Date, timezone: string,
): Promise<Interval[] | null> {
  try {
    const url = decrypt(encrypted, userId).replace(/^webcal:\/\//i, "https://");
    const response = await safeCanvasFetch(url, { Accept: "text/calendar" }, true, {
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    const bytes = await readBoundedBody(response, maxBytes);
    return expandBusyCalendar(new TextDecoder("utf-8", { fatal: true }).decode(bytes), from, to, timezone);
  } catch {
    // fetch and parser errors can contain private subscription details
    return null;
  }
}
