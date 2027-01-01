"use client";

import { useState } from "react";
import CalendarDialog from "@/components/calendar/calendar-dialog";
import useCalendarStore, { type TimeBlock } from "@/lib/notes/state/calendar";
import { formatClockTime, formatDateKey, parseDateKey } from "@/lib/notes/utils/calendar-date";
import useI18n from "@/lib/notes/hooks/use-i18n";
import type { Assignment } from "@/lib/notes/state/assignments";
import FormField, { dialogBody, FormError, submitClass } from "./form-field";
import { overlapsBlock } from "./month-view-utils";

interface StudyBlockDialogProps {
  onClose: () => void;
  initialDate: string;
  assignment?: Assignment;
  block?: TimeBlock;
}

function defaultTimeRange(dateKey: string) {
  const now = new Date();
  if (formatDateKey(now) !== dateKey) {
    return { start: "09:00", end: "09:30" };
  }

  const rounded = new Date(now);
  rounded.setSeconds(0, 0);
  rounded.setMinutes(Math.ceil(rounded.getMinutes() / 30) * 30);
  const end = new Date(rounded.getTime() + 30 * 60_000);
  return { start: formatClockTime(rounded), end: formatClockTime(end) };
}

function localDateTime(dateKey: string, time: string): Date | null {
  const date = parseDateKey(dateKey);
  const match = /^(\d{2}):(\d{2})$/.exec(time);
  if (!date || !match) return null;
  const hour = Number.parseInt(match[1], 10);
  const minute = Number.parseInt(match[2], 10);
  if (hour > 23 || minute > 59) return null;
  return new Date(date.year, date.month - 1, date.day, hour, minute, 0, 0);
}

export default function StudyBlockDialog({
  onClose,
  initialDate,
  assignment,
  block,
}: StudyBlockDialogProps) {
  const { t } = useI18n();
  const createTimeBlock = useCalendarStore((state) => state.createTimeBlock);
  const moveTimeBlock = useCalendarStore((state) => state.moveTimeBlock);
  const timeBlocks = useCalendarStore((state) => state.timeBlocks);
  const [title, setTitle] = useState(block?.assignment_title ?? block?.title ?? assignment?.title ?? "");
  const [date, setDate] = useState(initialDate);
  const [times] = useState(() => block
    ? { start: formatClockTime(new Date(block.starts_at)), end: formatClockTime(new Date(block.ends_at)) }
    : defaultTimeRange(initialDate));
  const [start, setStart] = useState(times.start);
  const [end, setEnd] = useState(times.end);
  const [edited, setEdited] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const startsAt = localDateTime(date, start);
    const endsAt = localDateTime(date, end);
    if (!startsAt || !endsAt || endsAt.getTime() <= startsAt.getTime()) {
      setError(t("End time must be after start time"));
      return;
    }

    if (overlapsBlock(timeBlocks, startsAt, endsAt, block?.id)) {
      setError(t("This time overlaps another study block"));
      return;
    }

    setSaving(true);
    setError(null);
    const run = async () => {
      const saved = block
        ? await moveTimeBlock(block.id, startsAt, endsAt)
        : await createTimeBlock({
            assignment_id: assignment?.id,
            title: assignment?.title ?? (title.trim() || undefined),
            starts_at: startsAt.toISOString(),
            ends_at: endsAt.toISOString(),
          });
      if (!saved) {
        setError(t("Something went wrong"));
        return;
      }
      onClose();
    };
    await run()
      .finally(() => {
        setSaving(false);
      });
  };

  return (
    <CalendarDialog
      onClose={onClose}
      closeDisabled={saving}
      dirty={edited}
      title={block ? t("Move study block") : t("Add study block")}
      className="sm:max-w-sm"
    >
      <form
        onChangeCapture={() => setEdited(true)}
        onSubmit={handleSubmit}
        {...dialogBody}
      >
        <FormField
          label={t("Title")}
          value={title}
          readOnly={!!assignment || !!block}
          onChange={setTitle}
          placeholder={t("Study block")}
          autoFocus={!block}
        />
        <FormField label={t("Date")} type="date" value={date} onChange={setDate} autoFocus={!!block} required />
        <div className="grid grid-cols-2 gap-3">
          <FormField label={t("Start")} type="time" value={start} onChange={setStart} required />
          <FormField label={t("End")} type="time" value={end} onChange={setEnd} required />
        </div>

        {error && <FormError>{error}</FormError>}

        <button
          type="submit"
          disabled={saving}
          className={`${submitClass} w-full`}
        >
          {block
            ? saving ? t("Saving...") : t("Save changes")
            : saving ? t("Creating...") : t("Add study block")}
        </button>
      </form>
    </CalendarDialog>
  );
}
