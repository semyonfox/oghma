"use client";

import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import Link from "next/link";
import { Dialog, DialogBackdrop, DialogTitle } from "@headlessui/react";
import { CheckCircleIcon, XMarkIcon } from "@heroicons/react/24/outline";
import CanvasProse from "./canvas-prose";
import { readCanvasAssignmentInstanceConflict } from "@/lib/canvas/assignment-conflict";
import { assignmentFeedbackSchema, type AssignmentFeedback } from "@/lib/canvas/assignment-feedback";
import { submissionDetails, type SubmissionDetails, type SubmissionReceipt } from "@/lib/canvas/submission";
import type { StudentAssignment } from "@/lib/canvas-mcp/src/tools/coursework";
import { syncNativeReminders } from "@/lib/native-app";
import useAssignmentStore, { type Assignment } from "@/lib/notes/state/assignments";
import useSheetClose from "@/components/navigation/use-sheet-close";
import SheetPanel from "@/components/navigation/sheet-panel";
import SheetHandle from "@/components/navigation/sheet-handle";
import useI18n from "@/lib/notes/hooks/use-i18n";
import { isRtlLocale } from "@/locales";
import AssignmentMaterials from "./assignment-materials";
import { AssignmentFileView, type AssignmentFile } from "./assignment-file";
import SubmissionForm from "./submission-form";
import { AssignmentPanel, AttemptRecord, FeedbackRecord, PledgeAcceptance } from "./assignment-record";
import DeadlineMoved from "./deadline-moved";
import { formatDate, WorkStatus } from "./coursework-labels";

export interface CourseworkSelection {
  source: "coursework";
  domain: string;
  courseId: string;
  course_name: string;
  item: StudentAssignment;
  feedback?: AssignmentFeedback | null;
}

type Section = "brief" | "submit" | "feedback" | "history";

function assignmentEndpoint(assignment: Assignment | CourseworkSelection) {
  if (assignment.source !== "coursework") {
    return assignment.source === "canvas" ? `/api/assignments/${assignment.id}/canvas` : null;
  }
  const params = new URLSearchParams({
    domain: assignment.domain,
    courseId: assignment.courseId,
    assignmentId: assignment.item.id,
  });
  return `/api/canvas/coursework/assignment?${params}`;
}

async function loadFailure(response: Response) {
  if (response.status === 409) {
    const conflict = await readCanvasAssignmentInstanceConflict(response);
    return conflict ?? "Your Canvas token is invalid or expired. Please reconnect.";
  }
  if (response.status === 403 || response.status === 404) {
    return z.object({ error: z.string() }).parse(await response.json()).error;
  }
  return "Could not load Canvas details. Try again.";
}

function fileQuery(url: string, assignmentId: string) {
  const { hostname, pathname } = new URL(url);
  return new URLSearchParams({ domain: hostname, courseId: pathname.split("/")[2], assignmentId }).toString();
}

function Restriction({ details, now }: { details: SubmissionDetails; now: number }) {
  const { t, activeLocale } = useI18n();
  const { unlock_at, lock_at } = details.assignment;
  const opens = unlock_at && Date.parse(unlock_at) > now ? formatDate(unlock_at, activeLocale) : null;
  if (!details.restriction) return null;
  const reasons = {
    locked: opens
      ? t("This assignment opens on {date}. The instructions and files show here then.", { date: opens })
      : t("Your lecturer has locked this assignment. Ask them when it opens."),
    closed: t("Submissions closed on {date}. Contact your lecturer if you still need to hand this in.", {
      date: lock_at ? formatDate(lock_at, activeLocale) : "",
    }),
    excused: t("You are excused from this assignment."),
    attempts: t("You have used all available attempts."),
    group: t("Submit group work in Canvas so you can check who it covers."),
    external: t("Open Canvas to use the required submission tool."),
    unsupported: t("This assignment does not accept a file, text or website submission here."),
    unavailable: t("Check submission availability in Canvas."),
  };
  return <p className="text-sm leading-relaxed text-text-secondary">{reasons[details.restriction]}</p>;
}

export default function AssignmentDetails({
  assignment,
  onClose,
  initialSection = "brief",
  onSubmitted,
}: {
  assignment: Assignment | CourseworkSelection;
  onClose: () => void;
  initialSection?: Section;
  onSubmitted?: () => void;
}) {
  const { t, activeLocale } = useI18n();
  const endpoint = assignmentEndpoint(assignment);
  const [details, setDetails] = useState<SubmissionDetails | null>(null);
  const [error, setError] = useState("");
  const [errorStatus, setErrorStatus] = useState(0);
  const [reload, setReload] = useState(0);
  const [section, setSection] = useState<Section>(initialSection);
  const [edited, setEdited] = useState(false);
  const [saving, setSaving] = useState(false);
  const [sent, setSent] = useState<SubmissionReceipt | null>(null);
  const [now, setNow] = useState(Date.now);
  const [file, setFile] = useState<AssignmentFile | null>(null);
  const opener = useRef<Element | null>(null);
  const loading = !!endpoint && !details && !error;

  const close = useSheetClose({ onClose: finishClose, dirty: edited && !sent, disabled: saving });

  function finishClose() {
    onClose();
    if (sent) {
      // a submitted row can leave the tracker and unmount its dialog
      void useAssignmentStore.getState().fetchAssignments();
      void syncNativeReminders().catch(() => {});
      onSubmitted?.();
    }
  }
  function openFile(next: AssignmentFile) {
    opener.current = document.activeElement;
    setFile(next);
  }
  useEffect(() => {
    if (!file && opener.current instanceof HTMLElement) opener.current.focus();
  }, [file]);
  function recheck() {
    setSection("history");
    setDetails(null);
    setError("");
    setReload((value) => value + 1);
  }

  useEffect(() => {
    if (!endpoint) return;
    const controller = new AbortController();
    async function load(path: string) {
      try {
        const response = await fetch(path, { signal: controller.signal, cache: "no-store" });
        if (!response.ok) {
          const message = await loadFailure(response);
          if (controller.signal.aborted) return;
          setErrorStatus(response.status);
          setError(message);
          return;
        }
        const data = submissionDetails.parse(await response.json());
        if (controller.signal.aborted) return;
        setDetails(data);
        setNow(Date.now());
      } catch {
        if (controller.signal.aborted) return;
        setErrorStatus(0);
        setError("Could not load Canvas details. Try again.");
      }
    }
    void load(endpoint);
    return () => controller.abort();
  }, [endpoint, reload]);

  useEffect(() => {
    if (!details || sent) return;
    const { due_at, lock_at } = details.assignment;
    const next = Math.min(
      ...[due_at, lock_at].map((date) => (date ? Date.parse(date) : 0)).filter((time) => time >= now),
    );
    if (!Number.isFinite(next)) return;
    const timer = window.setTimeout(() => setNow(Date.now()), Math.min(next - Date.now() + 1, 2_147_483_647));
    return () => window.clearTimeout(timer);
  }, [details, now, sent]);

  const live = assignment.source === "coursework";
  const savedId = live ? details?.trackerId : assignment.id;
  const { assignments } = useAssignmentStore();
  const saved = assignments.find(({ id }) => id === savedId);
  const item: StudentAssignment =
    details?.assignment ??
    (live
      ? assignment.item
      : {
          id: assignment.canvas_assignment_id ?? assignment.id,
          name: assignment.title,
          due_at: assignment.due_at,
          points_possible: assignment.points_possible,
          submission: {
            submitted_at: assignment.submitted_at,
            score: assignment.score,
            grade: assignment.grade,
            graded_at: assignment.graded_at,
          },
        });
  const description = details ? details.description : live || error ? null : assignment.description;
  const stored = assignmentFeedbackSchema.safeParse(assignment.feedback);
  const feedback = details?.feedback ?? (stored.success ? stored.data : null);
  const count = (details?.history.length ?? 0) + (sent ? 1 : 0);
  const sections = {
    brief: t("Instructions"),
    submit: sent ? t("Receipt") : t("Submit"),
    feedback: t("Feedback"),
    history: t("Attempts"),
  };
  const unopened = !!item.unlock_at && Date.parse(item.unlock_at) > now;
  const loosePledges =
    details?.pledges.filter(({ attempt }) => !details.history.some((entry) => entry.attempt === attempt)) ?? [];
  const query = details ? fileQuery(details.url, details.assignment.id) : "";
  const showForm = details && endpoint && !details.restriction && !sent;

  function dateLabel(label: string, value: string | null | undefined, empty?: string, className = "") {
    if (!value && !empty) return null;
    return (
      <div className={`min-w-0 ${className}`}>
        <dt className="text-text-tertiary">{label}</dt>
        <dd>{value ? <time dateTime={value}>{formatDate(value, activeLocale)}</time> : empty}</dd>
      </div>
    );
  }

  return (
    <Dialog open onClose={file ? () => setFile(null) : close} dir={isRtlLocale(activeLocale) ? "rtl" : "ltr"} className="relative z-[70]">
      <DialogBackdrop className="fixed inset-0 bg-black/45" />
      <div className="fixed inset-0 flex items-end justify-center sm:items-center sm:p-4">
        <SheetPanel
          open={!saving && !file} onClose={close}
          className="relative flex h-[92dvh] w-full flex-col overflow-hidden rounded-t-radius-xl border border-border bg-surface-overlay text-text shadow-float sm:h-[min(44rem,calc(100dvh-2rem))] sm:max-w-2xl sm:rounded-radius-xl"
        >
          <SheetHandle />
          <div inert={!!file} className="flex min-h-0 flex-1 flex-col">
            <div data-sheet-drag className="touch-none select-none min-h-11 flex shrink-0 items-start gap-3 px-4 pb-3 pt-4 sm:px-6 sm:pt-5">
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-x-3 whitespace-nowrap">
                  <p className="min-w-0 truncate text-xs text-text-secondary">
                    {assignment.course_name ?? t("Tasks")}
                  </p>
                  {details && !sent && <WorkStatus item={item} now={now} dateShown />}
                </div>
                <div className="mt-1 min-h-[2lh] text-xl leading-tight sm:text-2xl sm:leading-tight [@media(max-height:30rem)]:min-h-0">
                  <DialogTitle
                    title={item.name}
                    className="line-clamp-2 font-serif font-semibold tracking-tight [overflow-wrap:anywhere] [@media(max-height:30rem)]:line-clamp-1"
                  >
                    {item.name}
                  </DialogTitle>
                </div>
                <dl className="mt-2 flex gap-x-4 text-xs tabular-nums text-text-secondary sm:gap-x-8 sm:text-sm [@media(max-height:30rem)]:hidden">
                  {dateLabel(t("Due"), item.due_at, t("No due date"))}
                  {endpoint &&
                    dateLabel(
                      t("Available until"),
                      item.lock_at,
                      details ? t("No closing date") : "–",
                      unopened ? "max-sm:hidden" : "",
                    )}
                  {unopened && dateLabel(t("Available from"), item.unlock_at)}
                </dl>
                {saved && <DeadlineMoved assignment={saved} shownDueAt={item.due_at} className="mt-1" />}
              </div>
              <button
                type="button"
                aria-label={t("Close")}
                disabled={saving}
                onClick={close}
                className="-me-2 -mt-2 grid size-11 shrink-0 place-items-center rounded-radius-md text-text-secondary hover:bg-subtle disabled:opacity-40"
              >
                <XMarkIcon className="size-5" />
              </button>
            </div>
            {endpoint && (
              <div className="flex shrink-0 border-b border-border-subtle px-2 sm:gap-4 sm:px-5">
                {(["brief", "submit", "feedback", "history"] as const).map((key) => (
                  <button
                    type="button"
                    key={key}
                    aria-pressed={section === key}
                    disabled={saving}
                    onClick={() => setSection(key)}
                    className="min-h-11 min-w-0 flex-auto border-b-2 border-transparent px-1 text-[13px] font-medium text-text-secondary [overflow-wrap:anywhere] hover:text-text aria-pressed:border-accent aria-pressed:text-text sm:flex-none sm:px-1.5 sm:text-sm"
                  >
                    {sections[key]}
                    {key === "history" && count > 0 && <span className="hidden sm:inline"> ({count})</span>}
                  </button>
                ))}
              </div>
            )}
            {showForm && (
              <div
                hidden={section !== "submit"}
                onChangeCapture={() => setEdited(true)}
                className={section === "submit" ? "flex min-h-0 flex-1 flex-col" : "hidden"}
              >
                <SubmissionForm
                  key={details.reviewKey}
                  details={details}
                  now={now}
                  endpoint={endpoint}
                  saving={saving}
                  setSaving={setSaving}
                  onReceipt={setSent}
                  onRecheck={recheck}
                />
              </div>
            )}
            {(!showForm || section !== "submit") && (
              <AssignmentPanel
                key={section}
                url={details?.url}
                pending={loading}
                action={
                  section !== "submit" &&
                  details &&
                  !details.restriction && (
                    <button
                      type="button"
                      onClick={() => setSection("submit")}
                      className="min-h-11 rounded-radius-md bg-action px-4 text-sm font-medium text-on-action hover:bg-action-hover"
                    >
                      {sent ? t("Receipt") : details.attempt ? t("New attempt") : t("Submit to Canvas")}
                    </button>
                  )
                }
              >
                {loading && (
                  <p role="status" className="text-sm text-text-secondary">
                    {t("Loading...")}
                  </p>
                )}
                {error && (
                  <div role="alert" className="space-y-2 text-sm text-error-700 dark:text-error-300">
                    <p>{t(error)}</p>
                    {errorStatus === 409 && (
                      <Link href="/settings#canvas" className="flex min-h-11 items-center text-accent underline">
                        {t("Reconnect Canvas in Settings")}
                      </Link>
                    )}
                    {![403, 404, 409].includes(errorStatus) && (
                      <button
                        onClick={() => {
                          setError("");
                          setReload((value) => value + 1);
                        }}
                        className="min-h-11 text-accent underline"
                      >
                        {t("Try again")}
                      </button>
                    )}
                  </div>
                )}
                {section === "brief" && !loading && (
                  <section className="space-y-4">
                    {description ? (
                      endpoint ? (
                        <CanvasProse html={description} canvasUrl={details?.url} onFile={details ? openFile : undefined} />
                      ) : (
                        <p className="whitespace-pre-wrap text-sm text-text-secondary">{description}</p>
                      )
                    ) : (
                      !error &&
                      details?.restriction !== "locked" && (
                        <p className="text-sm text-text-tertiary">{t("No description")}</p>
                      )
                    )}
                    {details && <Restriction details={details} now={now} />}
                    {details && !(unopened && details.restriction === "locked") && (
                      <AssignmentMaterials
                        assignmentId={details.trackerId}
                        canImport={details.contentImport}
                        query={query}
                        onFile={openFile}
                      />
                    )}
                    {details && (
                      <p className="text-xs leading-relaxed text-text-tertiary">
                        {t("Marking a task done only updates your tracker. It does not submit work to Canvas.")}
                      </p>
                    )}
                  </section>
                )}
                {section === "submit" &&
                  details &&
                  (sent ? (
                    <div className="space-y-3">
                      <p
                        role="status"
                        className="flex items-center gap-2 font-medium text-success-700 dark:text-success-400"
                      >
                        <CheckCircleIcon className="size-5" />
                        {t("Submitted to Canvas")}
                      </p>
                      <AttemptRecord record={sent.receipt} possible={item.points_possible} pledge={sent.pledge} query={query} onFile={openFile} />
                      <p className="text-xs tabular-nums text-text-secondary">
                        {t("Submission ID")} · {sent.id}
                      </p>
                    </div>
                  ) : (
                    <Restriction details={details} now={now} />
                  ))}
                {section === "feedback" && !loading && (details || !error || item.submission?.graded_at || feedback) && (
                  <FeedbackRecord item={item} details={details} feedback={feedback} />
                )}
                {section === "history" && details && (
                  <section className="space-y-3">
                    {sent && <AttemptRecord record={sent.receipt} possible={item.points_possible} pledge={sent.pledge} query={query} onFile={openFile} />}
                    {details.history.map((entry) => (
                      <AttemptRecord
                        key={entry.attempt}
                        record={entry}
                        possible={item.points_possible}
                        pledge={details.pledges.find((pledge) => pledge.attempt === entry.attempt)}
                        query={query}
                        onFile={openFile}
                      />
                    ))}
                    {!sent && !count && (
                      <p className="text-sm text-text-secondary">{t("No attempts recorded")}</p>
                    )}
                    {loosePledges.map((pledge) => (
                      <PledgeAcceptance key={pledge.id} record={pledge} />
                    ))}
                  </section>
                )}
              </AssignmentPanel>
            )}
          </div>
          {file && details && (
            <AssignmentFileView file={file} query={query} canvasUrl={details.url} onBack={() => setFile(null)} />
          )}
        </SheetPanel>
      </div>
    </Dialog>
  );
}
