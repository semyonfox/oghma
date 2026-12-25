"use client";

import CalendarDialog from "@/components/calendar/calendar-dialog";
import DayAgenda from "@/components/calendar/day-agenda";
import { parseLocalDateKey } from "@/lib/notes/utils/calendar-date";
import useI18n from "@/lib/notes/hooks/use-i18n";
import { dateLocale } from "@/lib/i18n/date-locale";

interface DayAgendaDialogProps {
  open: boolean;
  onClose: () => void;
  dateKey: string;
  onAddTask: () => void;
  onRetry: () => void;
}

export default function DayAgendaDialog({
  open,
  onClose,
  dateKey,
  onAddTask,
  onRetry,
}: DayAgendaDialogProps) {
  const { activeLocale } = useI18n();
  const date = parseLocalDateKey(dateKey);
  const title = date
    ? new Intl.DateTimeFormat(dateLocale(activeLocale), {
        weekday: "long",
        day: "numeric",
        month: "long",
      }).format(date)
    : dateKey;

  return (
    <CalendarDialog open={open} onClose={onClose} title={title} className="sm:h-[min(42rem,calc(100dvh-2rem))] sm:max-w-lg">
      <DayAgenda
        dateKey={dateKey}
        onAddTask={onAddTask}
        onRetry={onRetry}
        showHeading={false}
      />
    </CalendarDialog>
  );
}
