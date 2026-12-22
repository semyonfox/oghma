"use client";

import { useEffect, useState } from "react";
import { Dialog, DialogBackdrop, DialogPanel, DialogTitle } from "@headlessui/react";
import DOMPurify from "dompurify";
import AssignmentMaterials from "./assignment-materials";
import { readCanvasAssignmentInstanceConflict } from "@/lib/canvas/assignment-conflict";
import { assignmentFeedbackSchema } from "@/lib/canvas/assignment-feedback";
import { z } from "zod";
import useAssignmentStore, { type Assignment } from "@/lib/notes/state/assignments";
import useSwipeDismiss from "@/components/navigation/use-swipe-dismiss";
import useI18n from "@/lib/notes/hooks/use-i18n";

const detailsSchema = z.object({
  url: z.url().refine(value => value.startsWith("https://")),
  description: z.string().nullable(), types: z.array(z.string()),
  locked: z.boolean(), submittedAt: z.string().nullable(),
});

function renderInstructions(html: string, canvasUrl?: string) {
  if (typeof window === "undefined") return "";
  const clean = DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ["style", "form", "input", "button"],
    // inline styles or app classes (fixed inset-0) could pin it over the app
    FORBID_ATTR: ["style", "class"],
  });
  const document = new DOMParser().parseFromString(clean, "text/html");
  for (const link of document.querySelectorAll("a[href]")) {
    try {
      const url = new URL(link.getAttribute("href") ?? "", canvasUrl);
      if (!["https:", "http:", "mailto:"].includes(url.protocol)) throw new Error();
      link.setAttribute("href", url.href);
      link.setAttribute("target", "_blank");
      link.setAttribute("rel", "noopener noreferrer");
    } catch {
      link.removeAttribute("href");
    }
  }
  for (const image of document.querySelectorAll("img[src]")) {
    try {
      const url = new URL(image.getAttribute("src") ?? "", canvasUrl);
      if (url.protocol !== "https:") throw new Error();
      image.setAttribute("src", url.href);
      image.removeAttribute("srcset");
    } catch {
      image.remove();
    }
  }
  return document.body.innerHTML;
}

export default function AssignmentDetails({ assignment, onClose }: { assignment: Assignment; onClose: () => void }) {
  const { t } = useI18n();
  const [details, setDetails] = useState<z.infer<typeof detailsSchema> | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(assignment.source === "canvas");
  const [attempt, setAttempt] = useState(0);
  const [type, setType] = useState("online_text_entry");
  const [content, setContent] = useState("");
  const [saving, setSaving] = useState(false);
  const swipe = useSwipeDismiss({ open: !saving, onClose });
  const [submitted, setSubmitted] = useState(false);
  const [review, setReview] = useState(false);

  useEffect(() => {
    if (assignment.source !== "canvas") return;
    const controller = new AbortController();
    async function load() {
      setLoading(true);
      setDetails(null);
      setError("");
      const run = async () => {
        const response = await fetch(`/api/assignments/${assignment.id}/canvas`, { signal: controller.signal });
        if (!response.ok) {
          const conflict = await readCanvasAssignmentInstanceConflict(response);
          if (!conflict) throw new Error();
          if (!controller.signal.aborted) setError(conflict);
          return;
        }
        const result = detailsSchema.parse(await response.json());
        if (controller.signal.aborted) return;
        setDetails(result);
        setType(result.types.includes("online_text_entry") ? "online_text_entry" : "online_url");
      };
      await run()
        .catch(() => {
          if (!controller.signal.aborted) setError("Could not load Canvas details. Try again.");
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }
    void load();
    return () => controller.abort();
  }, [assignment.id, assignment.source, attempt]);

  const feedback = assignmentFeedbackSchema.safeParse(assignment.feedback);
  const description = details?.description ?? assignment.description;
  const canSubmit = details && !details.locked && details.types.some(value => value === "online_text_entry" || value === "online_url");
  const inputClass = "w-full rounded-radius-md border border-border-subtle bg-surface p-3 text-sm text-text-secondary";

  async function submit() {
    if (saving) return;
    setSaving(true);
    setError("");
    const run = async () => {
      const response = await fetch(`/api/assignments/${assignment.id}/canvas`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type, content }),
      });
      if (!response.ok) {
        const conflict = await readCanvasAssignmentInstanceConflict(response);
        if (!conflict) throw new Error();
        setDetails(null);
        setError(conflict);
        return;
      }
      setSubmitted(true);
      setReview(false);
      // the server marks the task done, so pull that into the tracker
      void useAssignmentStore.getState().fetchAssignments();
    };
    await run()
      .catch(() => {
        setError("Submission could not be confirmed. Check Canvas before trying again.");
      })
      .finally(() => {
        setSaving(false);
      });
  }

  return (
    <Dialog open onClose={() => { if (!saving) onClose(); }} className="relative z-[70]">
      <DialogBackdrop className="fixed inset-0 bg-black/50 backdrop-blur-[1px]" />
      <div className="fixed inset-0 flex items-end justify-center sm:items-center sm:p-4">
        <DialogPanel {...swipe} className="max-h-[90dvh] w-full overflow-y-auto rounded-t-radius-lg border border-border-subtle bg-surface-overlay shadow-xl sm:max-w-2xl sm:rounded-radius-lg">
          <div className="flex items-start justify-between gap-4 border-b border-border-subtle p-5">
            <div>
              <p className="text-xs text-text-tertiary">{assignment.course_name ?? t("Tasks")}</p>
              <DialogTitle className="mt-1 font-serif text-xl font-semibold tracking-tight text-text">{assignment.title}</DialogTitle>
              <p className="mt-2 font-mono text-sm text-text-secondary">{assignment.due_at ? new Date(assignment.due_at).toLocaleString() : t("No due date")}</p>
            </div>
            <button disabled={saving} onClick={onClose} className="min-h-11 px-2 text-sm text-text-secondary">{t("Close")}</button>
          </div>
          <div className="space-y-5 p-5">
            {assignment.graded_at && <section className="space-y-3 rounded-radius-md border border-border-subtle p-4">
              <h3 className="font-medium text-text">{t("Feedback")}</h3>
              <p className="text-sm tabular-nums text-text-secondary">{assignment.score != null ? `${assignment.score}${assignment.points_possible != null ? ` / ${assignment.points_possible}` : ""}` : assignment.grade ?? t("Graded")} · {t("Graded")} {new Date(assignment.graded_at).toLocaleString()}</p>
              {feedback.success && feedback.data.comments.length ? feedback.data.comments.map((comment, index) => <div key={index}>
                <p className="text-xs text-text-tertiary">{comment.author_name}{comment.created_at && ` · ${new Date(comment.created_at).toLocaleString()}`}</p>
                <p className="whitespace-pre-wrap break-words text-sm text-text-secondary">{comment.comment}</p>
              </div>) : <p className="text-sm text-text-tertiary">{t("No written feedback")}</p>}
              {feedback.success && !!feedback.data.rubric?.length && <div className="space-y-2">
                <h4 className="text-sm font-medium text-text">{t("Rubric")}</h4>
                {feedback.data.rubric.map(criterion => <div key={criterion.id} className="border-t border-border-subtle pt-2 text-sm text-text-secondary">
                  <p>{criterion.description}{criterion.points != null && <span className="ml-2 tabular-nums">{criterion.points}{criterion.possible != null && ` / ${criterion.possible}`}</span>}</p>
                  {criterion.comment && <p className="whitespace-pre-wrap break-words">{criterion.comment}</p>}
                </div>)}
              </div>}
            </section>}
            {description ? assignment.source === "canvas" ? (
              <div className="prose prose-sm max-w-none text-text-secondary [&_a]:text-accent [&_a]:underline" dangerouslySetInnerHTML={{ __html: renderInstructions(description, details?.url) }} />
            ) : <p className="whitespace-pre-wrap text-sm text-text-secondary">{description}</p> : <p className="text-sm text-text-tertiary">{t("No description")}</p>}
            {loading && <p role="status" className="text-sm text-text-tertiary">{t("Loading...")}</p>}
            {details && <a href={details.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center rounded-radius-md border border-border bg-surface px-4 text-sm text-text hover:bg-subtle">{t("Open in Canvas")} ↗</a>}
            {details?.locked && <p className="text-sm text-text-secondary">{t("This assignment is locked in Canvas.")}</p>}
            {details && <AssignmentMaterials assignmentId={assignment.id} />}
            {(details?.submittedAt || assignment.submitted_at) && <p className="text-sm text-text-secondary">{t("Previously submitted")} · {new Date(details?.submittedAt ?? assignment.submitted_at!).toLocaleString()}</p>}
            {submitted ? <p role="status" className="text-sm text-success-700 dark:text-success-400">{t("Submitted to Canvas. Open Canvas to view your submission.")}</p> : canSubmit ? (
              <form className="space-y-3 border-t border-border-subtle pt-5" onSubmit={event => { event.preventDefault(); setReview(true); }}>
                <h3 className="font-medium text-text">{t("Submit to Canvas")}</h3>
                <label className="block text-sm text-text-secondary">{t("Submission type")}
                  <select value={type} disabled={saving || review} onChange={event => setType(event.target.value)} className={`${inputClass} mt-1`}>
                    {details.types.includes("online_text_entry") && <option value="online_text_entry">{t("Text entry")}</option>}
                    {details.types.includes("online_url") && <option value="online_url">{t("Website URL")}</option>}
                  </select>
                </label>
                <label className="block text-sm text-text-secondary">{type === "online_url" ? t("Website URL") : t("Your submission")}
                  {type === "online_url" ? <input type="url" required pattern="https?://.*" maxLength={4000} value={content} disabled={saving || review} onChange={event => setContent(event.target.value)} className={`${inputClass} mt-1`} /> : <textarea required rows={7} maxLength={100000} value={content} disabled={saving || review} onChange={event => setContent(event.target.value)} className={`${inputClass} mt-1`} />}
                </label>
                {review ? <div className="space-y-3">
                  <p className="text-sm text-text-secondary">{t("This sends your work to your lecturer in Canvas. Check the content above before submitting.")}</p>
                  <button type="button" disabled={saving} onClick={() => void submit()} className="min-h-11 rounded-radius-md bg-action px-4 text-sm text-on-action hover:bg-action-hover">{saving ? t("Submitting...") : t("Confirm submission")}</button>
                  <button type="button" disabled={saving} onClick={() => setReview(false)} className="min-h-11 px-4 text-sm text-text-secondary">{t("Back to editing")}</button>
                </div> : <button type="submit" disabled={!content.trim()} className="min-h-11 rounded-radius-md bg-action px-4 text-sm text-on-action hover:bg-action-hover disabled:opacity-50">{t("Review submission")}</button>}
              </form>
            ) : details && !details.locked && <p className="text-sm text-text-secondary">{t("Complete this assignment in Canvas. File uploads, quizzes and external tools open there.")}</p>}
            {error && <div role="alert" className="text-sm text-error-700 dark:text-error-300"><p>{t(error)}</p>{!details && !loading && <button onClick={() => setAttempt(value => value + 1)} className="min-h-11 underline">{t("Try again")}</button>}</div>}
            <p className="text-xs text-text-tertiary">{t("Marking a task done only updates your tracker. It does not submit work to Canvas.")}</p>
          </div>
        </DialogPanel>
      </div>
    </Dialog>
  );
}
