"use client";

import { useState } from "react";
import {
  AdjustmentsHorizontalIcon,
  ChatBubbleLeftEllipsisIcon,
  ChevronRightIcon,
  MagnifyingGlassIcon,
} from "@heroicons/react/24/outline";
import { workStatus } from "@/lib/canvas-mcp/src/tools/coursework";
import type { CourseDetails, CourseworkOverview } from "@/lib/canvas/coursework";
import type { Assignment } from "@/lib/notes/state/assignments";
import useI18n from "@/lib/notes/hooks/use-i18n";
import type { CourseworkSelection } from "./assignment-details";
import AssignmentTypeIcon from "./assignment-type-icon";
import { formatDate, formatScore, WorkStatus } from "./coursework-labels";
import { ChevronUpDownIcon } from "@heroicons/react/20/solid";

type Row = CourseworkSelection & { cached?: boolean };

function rowsFor(
  overview: CourseworkOverview,
  book: CourseDetails | null,
  saved: Assignment[],
  feedback: boolean,
): Row[] {
  const { domain } = overview;
  if (book) {
    return book.groups.flatMap((group) =>
      group.assignments.map((item) => ({
        source: "coursework" as const,
        domain,
        courseId: book.course.id,
        course_name: book.course.name,
        item,
        feedback: book.feedback?.[item.id],
      })),
    );
  }
  const courses = new Map(overview.courses.map((course) => [course.id, course.name]));
  const rows = new Map<string, Row>();
  for (const item of overview.items) {
    const note = item.submission?.feedback;
    rows.set(`${item.course_id}/${item.id}`, {
      source: "coursework",
      domain,
      courseId: item.course_id,
      course_name: courses.get(item.course_id) || item.course_name || item.course_id,
      item,
      feedback: note?.comment
        ? {
            comments: [{ comment: note.comment, author_name: note.author_name ?? "", created_at: null }],
            rubric: null,
          }
        : null,
    });
  }
  if (feedback) {
    for (const a of saved) {
      if (
        a.canvas_domain !== domain ||
        !a.canvas_course_id ||
        !a.canvas_assignment_id ||
        !courses.has(a.canvas_course_id) ||
        !(a.feedback?.comments.length || a.feedback?.rubric?.length || a.graded_at)
      )
        continue;
      const key = `${a.canvas_course_id}/${a.canvas_assignment_id}`;
      const current = rows.get(key);
      if (current?.feedback || current?.item.submission?.posted_at === null) continue;
      rows.set(key, {
        source: "coursework",
        domain,
        courseId: a.canvas_course_id,
        course_name: courses.get(a.canvas_course_id) || a.course_name || a.canvas_course_id,
        feedback: a.feedback,
        cached: true,
        item: {
          ...current?.item,
          id: a.canvas_assignment_id,
          name: current?.item.name ?? a.title,
          due_at: current?.item.due_at ?? a.due_at,
          points_possible: a.points_possible,
          submission: {
            ...current?.item.submission,
            score: a.score,
            grade: a.grade,
            graded_at: a.graded_at,
            submitted_at: a.submitted_at,
          },
        },
      });
    }
  }
  return [...rows.values()];
}

const buckets = ["attention", "upcoming", "undated", "submitted", "graded", "other"] as const;
type Bucket = (typeof buckets)[number];
function bucketFor(row: Row, now: number): Bucket {
  switch (workStatus(row.item, now)) {
    case "redo":
    case "missing":
    case "overdue":
      return "attention";
    case "upcoming":
      return "upcoming";
    case "undated":
      return "undated";
    case "submitted":
      return "submitted";
    case "graded":
      return "graded";
    default:
      return "other";
  }
}

function time(row: Row, feedback: boolean) {
  const item = row.item;
  const date = feedback
    ? (item.submission?.graded_at ?? row.feedback?.comments.at(-1)?.created_at ?? item.due_at)
    : item.due_at;
  return date ? Date.parse(date) : 0;
}

function RowFeedback({ row }: { row: Row }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const comments = row.feedback?.comments ?? [];
  const latest = comments.at(-1);
  const long = comments.length > 1 || !!latest && (latest.comment.length > 90 || latest.comment.includes("\n"));
  const notes = [row.cached && t("Saved in OghmaNotes"), row.feedback?.rubric?.length && t("Rubric")].filter(Boolean);
  if (!latest && !notes.length) return null;
  return (
    <div className="space-y-2 pb-3.5 text-sm leading-relaxed text-text-secondary sm:ps-12">
      {open
        ? comments.map((comment, index) => (
            <p key={index} className="whitespace-pre-wrap [overflow-wrap:anywhere]">
              {comments.length > 1 && <span className="block text-xs font-medium">{comment.author_name}</span>}
              {comment.comment}
            </p>
          ))
        : latest && <p className="line-clamp-2 [overflow-wrap:anywhere]">{latest.comment}</p>}
      {long && (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="min-h-11 text-sm font-medium text-accent hover:underline lg:min-h-8"
        >
          {open ? t("Show less") : t("Show full comment")}
        </button>
      )}
      {!!notes.length && <p className="text-xs text-text-tertiary">{notes.join(" · ")}</p>}
    </div>
  );
}

export default function CourseworkList({
  overview,
  book,
  saved,
  feedback,
  open,
  now,
}: {
  overview: CourseworkOverview;
  book: CourseDetails | null;
  saved: Assignment[];
  feedback: boolean;
  open: (row: CourseworkSelection) => void;
  now: number;
}) {
  const { t, activeLocale } = useI18n();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("");
  const labels = {
    attention: t("Needs attention"),
    upcoming: t("Upcoming"),
    undated: t("No due date"),
    submitted: t("Submitted"),
    graded: t("Graded"),
    other: t("Other"),
  };
  const search = query.trim().toLocaleLowerCase(activeLocale);
  const rows = rowsFor(overview, book, saved, feedback).filter((row) => {
    const { item } = row;
    if (
      feedback &&
      !row.feedback &&
      !item.submission?.has_feedback &&
      !item.submission?.redo_request &&
      !item.submission?.graded &&
      item.submission?.score == null &&
      !item.submission?.grade &&
      !item.submission?.graded_at
    )
      return false;
    return !search || `${row.course_name} ${item.name}`.toLocaleLowerCase(activeLocale).includes(search);
  });
  const grouped = buckets.map((key) => {
    const items = rows.filter((row) => bucketFor(row, now) === key);
    const reverse = key === "graded" || key === "submitted" || key === "attention";
    items.sort((a, b) => (time(a, false) - time(b, false)) * (reverse ? -1 : 1));
    return { key, title: labels[key], items };
  });
  const sections = feedback
    ? [
        {
          key: "feedback",
          title: t("Feedback"),
          items: rows.sort((a, b) => time(b, true) - time(a, true)),
        },
      ]
    : grouped.filter((group) => !filter || group.key === filter);

  return (
    <div className="space-y-5">
      <div className="flex gap-2">
        <label className="flex min-h-11 min-w-0 flex-[1_1_12rem] items-center gap-2 rounded-radius-md border border-border bg-surface px-3 text-text-tertiary focus-within:ring-2 focus-within:ring-accent/40 lg:min-h-10">
          <MagnifyingGlassIcon className="size-4 shrink-0" aria-hidden="true" />
          <input
            type="search"
            className="min-w-0 flex-1 bg-transparent text-base text-text outline-none placeholder:text-text-tertiary md:text-sm"
            aria-label={t("Search assignments")}
            placeholder={t("Search assignments")}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        {!feedback && (
          <div className="relative grid min-h-11 min-w-11 place-items-center rounded-radius-md border border-border bg-surface focus-within:ring-2 focus-within:ring-accent/40 lg:min-h-10">
            <AdjustmentsHorizontalIcon
              className={`size-5 sm:hidden ${filter ? "text-accent" : "text-text-secondary"}`}
              aria-hidden="true"
            />
            <select
              aria-label={t("Status")}
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              className="absolute inset-0 w-full cursor-pointer appearance-none rounded-radius-md bg-surface px-3 text-base text-text opacity-0 sm:static sm:h-full sm:w-auto sm:pr-8 sm:text-sm sm:opacity-100"
            >
              <option value="">{t("All statuses")}</option>
              {grouped.map((group) => (
                <option value={group.key} key={group.key}>
                  {group.title} ({group.items.length})
                </option>
              ))}
            </select>
            <ChevronUpDownIcon className="pointer-events-none absolute right-2 hidden h-4 w-4 text-text-tertiary sm:block" aria-hidden="true" />
          </div>
        )}
      </div>
      {filter && (
        <button className="min-h-11 text-sm font-medium text-accent sm:hidden" onClick={() => setFilter("")}>
          {t("All statuses")}
        </button>
      )}
      {!book && (
        <p className="text-xs leading-relaxed text-text-secondary sm:text-sm">
          {feedback
            ? t("Recent Canvas activity and saved feedback. Select a course for its full record.")
            : t(
                "The past 14 days, the next 30 days and older missing work. Select a course for all assignments.",
              )}
        </p>
      )}
      {feedback && book?.feedback === null && (
        <p role="status" className="text-sm text-text-secondary">
          {t("Feedback unavailable")}
        </p>
      )}
      {sections
        .filter((group) => group.items.length)
        .map((group) => (
          <section key={group.key}>
            <h2 className="flex items-center gap-2 border-b border-border pb-2 text-base font-semibold">
              {group.title}
              <span className="text-sm font-normal tabular-nums text-text-tertiary">
                {group.items.length}
              </span>
            </h2>
            <ul className="divide-y divide-border-subtle">
              {group.items.map((row) => {
                const { item, courseId, course_name } = row;
                const quiz =
                  ("kind" in item && item.kind === "quiz") || item.submission_types?.includes("online_quiz");
                const comment = row.feedback?.comments.at(-1);
                const withFeedback = feedback || item.submission?.has_feedback;
                const scored = item.submission?.score != null || item.submission?.grade;
                const date = feedback ? (item.submission?.graded_at ?? comment?.created_at) : item.due_at;
                return (
                  <li key={`${courseId}-${item.id}`}>
                    <button
                      type="button"
                      aria-haspopup="dialog"
                      className="group -mx-2 grid w-[calc(100%+1rem)] grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 rounded-radius-md px-2 py-3.5 text-start hover:bg-subtle focus-visible:outline-2 focus-visible:outline-accent sm:grid-cols-[minmax(0,1fr)_minmax(9rem,auto)_8rem_1rem] sm:gap-x-5"
                      onClick={() => open(row)}
                    >
                      <span className="flex min-w-0 items-center gap-3">
                        <span className="hidden size-9 shrink-0 items-center justify-center rounded-radius-md bg-subtle text-text-secondary sm:flex">
                          {withFeedback ? (
                            <ChatBubbleLeftEllipsisIcon className="size-[18px]" aria-hidden="true" />
                          ) : (
                            <AssignmentTypeIcon
                              type={quiz ? "quiz" : "assignment"}
                              label={quiz ? t("Quiz") : t("Assignment")}
                              className="size-[18px]"
                            />
                          )}
                        </span>
                        <span className="min-w-0">
                          <span className="line-clamp-2 text-[15px] font-medium leading-snug [overflow-wrap:anywhere] group-hover:text-accent">
                            {item.name}
                          </span>
                          {!book && (
                            <span className="mt-1 block truncate text-xs text-text-secondary">
                              {course_name}
                            </span>
                          )}
                        </span>
                      </span>
                      <span className="col-start-1 row-start-2 text-xs tabular-nums text-text-secondary sm:col-start-2 sm:row-start-1 sm:text-end">
                        {date ? formatDate(date, activeLocale) : !feedback && t("No due date")}
                      </span>
                      <span className="col-start-2 row-start-1 flex max-w-32 flex-col items-end gap-1 text-end sm:col-start-3">
                        {scored ? (
                          <span className="text-sm font-medium tabular-nums">
                            {formatScore(
                              item.submission?.score,
                              item.points_possible,
                              item.submission?.grade,
                            )}
                          </span>
                        ) : null}
                        <WorkStatus item={item} now={now} dateShown={!feedback} />
                      </span>
                      <ChevronRightIcon
                        className="col-start-2 row-start-2 size-4 justify-self-end text-text-tertiary rtl:rotate-180 sm:col-start-4 sm:row-start-1"
                        aria-hidden="true"
                      />
                    </button>
                    {feedback && <RowFeedback row={row} />}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      {!sections.some((group) => group.items.length) && (
        <p className="py-12 text-center text-sm text-text-secondary">
          {feedback ? t("No feedback found") : t("No assignments found")}
        </p>
      )}
    </div>
  );
}
