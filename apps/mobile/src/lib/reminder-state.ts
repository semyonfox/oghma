import { z } from "zod";

const reminderItemSchema = z
  .object({
    id: z.string().uuid(),
    title: z.string().max(500),
    dueAt: z.string().datetime(),
    lockAt: z.string().datetime().nullable(),
    checkedAt: z.string().datetime(),
  })
  .strict();
export const reminderListSchema = z
  .object({ ownerId: z.string().uuid(), items: z.array(reminderItemSchema).max(50) })
  .strict();
type ReminderItem = z.infer<typeof reminderItemSchema>;

const HOUR = 3_600_000;
const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function when(value: string) {
  const date = new Date(value);
  const time = [date.getHours(), date.getMinutes()].map((part) => String(part).padStart(2, "0")).join(":");
  return `${weekdays[date.getDay()]} ${date.getDate()} ${months[date.getMonth()]}, ${time}`;
}

export function plannedReminders(items: ReminderItem[], now: number) {
  return items.flatMap((item) =>
    [48, 3].flatMap((hours) => {
      const at = Date.parse(item.dueAt) - hours * HOUR;
      if (at <= now) return [];
      const late = item.lockAt && Date.parse(item.lockAt) > Date.parse(item.dueAt)
        ? ` Canvas accepts it until ${when(item.lockAt)}.`
        : "";
      return [{
        id: `${item.id}:${hours}`,
        at,
        title: `${item.title} is due in ${hours} hours`,
        body: `Due ${when(item.dueAt)}. Nothing handed in when Canvas was last checked, ${when(item.checkedAt)}.${late}`,
      }];
    }),
  );
}
