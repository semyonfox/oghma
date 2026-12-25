"use client";

import { useState } from "react";
import { AcademicCapIcon } from "@heroicons/react/20/solid";
import type { CalendarExam } from "@/lib/notes/state/calendar";
import useI18n from "@/lib/notes/hooks/use-i18n";
import { isoToDateKey } from "@/lib/notes/utils/calendar-date";
import ExamDialog from "./exam-dialog";

/** an exam as a calendar chip, which opens it for editing */
export default function ExamTrigger({ exam, className = "" }: { exam: CalendarExam; className?: string }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        title={`${t("Exam")}: ${exam.name}`}
        onClick={(event) => {
          event.stopPropagation();
          setOpen(true);
        }}
        className={`flex min-w-0 items-center gap-1 rounded-radius-sm bg-accent-soft px-1.5 text-left font-semibold text-accent-soft-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${className}`}
      >
        <AcademicCapIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="sr-only">{t("Exam")}: </span>
        <span className="truncate">{exam.name}</span>
      </button>
      {open && (
        <ExamDialog
          open
          onClose={() => setOpen(false)}
          initialDate={isoToDateKey(exam.exam_at)}
          exam={exam}
        />
      )}
    </>
  );
}
