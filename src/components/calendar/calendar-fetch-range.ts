import { addDaysToDateKey, formatDateKey } from "@/lib/notes/utils/calendar-date";
import type { PhoneCalendarView } from "@/lib/notes/state/calendar";
import { getMonthGridRange } from "@/components/calendar/month-view-utils";

export const LIST_DAYS = 14;

// requests exactly the days the active view renders, so no cell is left empty
export function getCalendarFetchRange(currentDate: string, view: PhoneCalendarView) {
  const anchor = new Date(currentDate);
  if (view === "month") return getMonthGridRange(anchor);
  if (view === "list") {
    // the whole month grid, so moving a day at a time does not refetch
    const grid = getMonthGridRange(anchor);
    const listEnd = addDaysToDateKey(formatDateKey(anchor), LIST_DAYS - 1);
    return { ...grid, endDateKey: listEnd > grid.endDateKey ? listEnd : grid.endDateKey };
  }

  const monday = new Date(anchor);
  monday.setDate(anchor.getDate() - ((anchor.getDay() + 6) % 7));
  const startDateKey = formatDateKey(monday);
  return { startDateKey, endDateKey: addDaysToDateKey(startDateKey, 6) };
}
