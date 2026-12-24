import ical, { type CalendarResponse } from "node-ical";
import { safeCanvasFetch } from "@/lib/canvas/safe-fetch";
import { decrypt } from "@/lib/crypto";
import { readBoundedBody } from "@/lib/http/bounded-body";
import type { Interval } from "./plan";

const maxBytes = 5 * 1024 * 1024;
const maxInstances = 20_000;

function localiseFloatingTimes(text: string, timezone: string) {
  const lines = text.trim().replace(/\r?\n[ \t]/g, "").split(/\r?\n/);
  if (lines[0] !== "BEGIN:VCALENDAR" || lines.at(-1) !== "END:VCALENDAR")
    throw new Error("Invalid calendar");
  const floating = /^(DTSTART|DTEND|RECURRENCE-ID|EXDATE)(?:;VALUE=DATE-TIME)?:(?=\d{8}T\d{6}(?:,|$))/i;
  const stack: string[] = [];
  for (const [index, line] of lines.entries()) {
    if (line.startsWith("BEGIN:")) stack.push(line.slice(6));
    else if (line.startsWith("END:")) {
      if (stack.pop() !== line.slice(4)) throw new Error("Invalid calendar component");
    } else if (stack.at(-1) === "VEVENT") {
      lines[index] = line.replace(floating, `$1;TZID=${timezone}:`);
    }
  }
  if (stack.length) throw new Error("Incomplete calendar");
  return lines.join("\r\n");
}

export function parseBusyCalendar(text: string, timezone: string) {
  const calendar = ical.sync.parseICS(localiseFloatingTimes(text, timezone));
  if (!calendar.vcalendar) throw new Error("Invalid calendar");
  return calendar;
}

export function expandBusyCalendar(calendar: CalendarResponse, from: Date, to: Date): Interval[] {
  const busy: Interval[] = [];
  let expanded = 0;
  for (const event of Object.values(calendar)) {
    if (event?.type !== "VEVENT" || event.uid?.endsWith("@oghmanotes") ||
        event.datetype === "date" || event.status === "CANCELLED") continue;
    if (!(event.start instanceof Date) || !Number.isFinite(event.start.getTime()) ||
        (event.end !== undefined && (!(event.end instanceof Date) || !(event.end >= event.start)))) {
      throw new Error("Invalid event time");
    }
    const instances = ical.expandRecurringEvent(event, {
      from, to, expandOngoing: true, excludeExdates: true, includeOverrides: true, maxIterations: 10_000,
    });
    expanded += instances.length;
    if (expanded > maxInstances) throw new Error("Calendar is too large");
    for (const instance of instances) {
      if (instance.isFullDay || instance.event.status === "CANCELLED" ||
          (instance.event.transparency ?? event.transparency) === "TRANSPARENT") continue;
      const start = instance.start.getTime();
      const end = instance.end.getTime();
      if (end > start && end > from.getTime() && start < to.getTime()) busy.push({ start, end });
    }
  }
  return busy.sort((a, b) => a.start - b.start);
}

export async function readBusyCalendar(
  encrypted: string, userId: string, timezone: string,
): Promise<CalendarResponse | null> {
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
    return parseBusyCalendar(new TextDecoder("utf-8", { fatal: true }).decode(bytes), timezone);
  } catch {
    return null;
  }
}
