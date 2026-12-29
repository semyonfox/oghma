"use client";

import { userMessage } from "@/lib/user-message";
import { useEffect, useId, useState } from "react";
import { z } from "zod";
import { AiError } from "@/components/ai/ai-error";
import { explanationSchema, type Explanation } from "@/lib/canvas/assignment-file-explanation";
import { readCanvasAssignmentInstanceConflict } from "@/lib/canvas/assignment-conflict";
import { CanvasLink, DownloadLink, type AssignmentFile } from "./assignment-file";
import useI18n from "@/lib/notes/hooks/use-i18n";

const responseSchema = z.object({ materials: z.array(z.object({
  id: z.string(), name: z.string(),
  status: z.enum(["available", "imported", "importing", "unsupported", "unavailable", "trashed"]),
  pdfNoteId: z.string().uuid().nullish(), noteId: z.string().uuid().nullable(), url: z.url().refine(value => value.startsWith("https://")),
})) });
const importSchema = z.object({ queued: z.boolean(), jobId: z.string().uuid().optional() });

function FileExplanation({ assignmentId, noteId }: { assignmentId: string; noteId: string }) {
  const { t, activeLocale } = useI18n();
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<Explanation | null>(null);
  const [error, setError] = useState("");
  const loading = open && !result && !error;

  async function explain() {
    setOpen(true);
    setResult(null);
    setError("");
    const response = await fetch(`/api/assignments/${assignmentId}/materials/${noteId}/explain`, { method: "POST" });
    const data: unknown = await response.json();
    if (!response.ok) {
      setError(z.object({ error: z.string() }).parse(data).error);
      return;
    }
    setResult(explanationSchema.parse(data));
  }

  function showExplanation() {
    void explain().catch(() => setError("Could not explain this PDF. Try again."));
  }

  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        disabled={loading}
        onClick={() => open ? setOpen(false) : showExplanation()}
        className="min-h-11 min-w-11 rounded-radius-md border border-border px-3 text-sm font-medium text-text hover:bg-surface-elevated disabled:opacity-50"
      >
        {open ? t("Hide") : t("Explain")}
      </button>
      <div id={panelId} hidden={!open} className="min-w-0 basis-full space-y-3 break-words rounded-radius-md bg-surface-elevated p-4 text-sm leading-relaxed text-text-secondary">
        {loading && <p role="status">{t("Loading...")}</p>}
        {error && (
          <div role="alert" className="text-error-700 dark:text-error-300">
            <p><AiError message={error} /></p>
            <button type="button" onClick={showExplanation} className="min-h-11 text-accent underline">{t("Try again")}</button>
          </div>
        )}
        {result && (
          <>
            <p className="text-text">{result.summary}</p>
            {(result.pagesRead.length < result.totalPages || result.partialPage !== null) && (
              <p className="text-xs">
                {result.pagesRead.length === 1
                  ? t("Based on page {page} of {total}.", { page: result.pagesRead[0], total: result.totalPages })
                  : t("Based on pages {pages} of {total}.", {
                      pages: new Intl.ListFormat(activeLocale).format(result.pagesRead.map(String)),
                      total: result.totalPages,
                    })}
                {result.partialPage !== null && <> {t("Only part of page {page} was read.", { page: result.partialPage })}</>}
              </p>
            )}
            <ul className="divide-y divide-border-subtle">
              {result.points.map((point, index) => (
                <li key={index} className="pt-3">
                  <p>{point.text}</p>
                  <blockquote className="mt-1 border-l-2 border-border pl-3 text-xs leading-relaxed">{point.quote}</blockquote>
                  <a
                    href={`/notes/${noteId}?page=${point.page}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-11 min-w-11 items-center text-accent underline underline-offset-4"
                  >
                    {t("Page {page}", { page: point.page })}
                  </a>
                </li>
              ))}
            </ul>
            <p className="text-xs text-text-tertiary">{t("AI-generated. Check each point against the linked page.")}</p>
          </>
        )}
      </div>
    </>
  );
}

export default function AssignmentMaterials({
  assignmentId,
  canImport: importsOn,
  query,
  onFile,
}: {
  assignmentId: string | null;
  canImport: boolean;
  query: string;
  onFile: (file: AssignmentFile) => void;
}) {
  const canImport = importsOn && !!assignmentId;
  const endpoint = assignmentId ? `/api/assignments/${assignmentId}/materials` : `/api/canvas/coursework/assignment/materials?${query}`;
  const { t } = useI18n();
  const [materials, setMaterials] = useState<z.infer<typeof responseSchema>["materials"]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [queued, setQueued] = useState(false);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setLoading(true);
      const run = async () => {
        const response = await fetch(endpoint, { signal: controller.signal });
        if (!response.ok) {
          const conflict = await readCanvasAssignmentInstanceConflict(response);
          if (!conflict) throw new Error();
          if (!controller.signal.aborted) {
            setMaterials([]);
            setLoaded(false);
            setError(conflict);
          }
          return;
        }
        const data = responseSchema.parse(await response.json());
        if (controller.signal.aborted) return;
        setMaterials(data.materials);
        setLoaded(true);
      };
      await run()
        .catch(() => {
          if (!controller.signal.aborted) setError("Could not load assignment materials. Try again.");
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }
    void load();
    return () => controller.abort();
  }, [endpoint, refresh]);

  async function importMaterials() {
    setSaving(true);
    setError("");
    const run = async () => {
      const response = await fetch(endpoint, { method: "POST" });
      if (!response.ok) {
        const body: unknown = await response.json();
        const result = z.object({ error: z.string() }).safeParse(body);
        throw new Error(result.success ? result.data.error : "Could not import materials. Try again.");
      }
      const result = importSchema.parse(await response.json());
      setQueued(result.queued);
      setRefresh(value => value + 1);
    };
    await run()
      .catch((error: unknown) => {
        setError(userMessage(error, "Could not import materials. Try again."));
      })
      .finally(() => {
        setSaving(false);
      });
  }

  const labels = {
    available: canImport ? t("Ready to import") : "", imported: t("Imported"), importing: t("Importing..."),
    unsupported: "", unavailable: t("Unavailable in Canvas"), trashed: t("Restore from Trash to open"),
  };
  return (
    <section aria-label={t("Materials")} className="space-y-3 border-t border-border-subtle pt-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium text-text">{t("Materials")}</h3>
        <button type="button" disabled={loading || saving} onClick={() => { setError(""); setQueued(false); setRefresh(value => value + 1); }} className="min-h-11 px-2 text-sm text-text-secondary disabled:opacity-50">{t("Refresh materials")}</button>
      </div>
      {loading && <p role="status" className="text-sm text-text-tertiary">{t("Loading materials...")}</p>}
      {loaded && !loading && materials.length === 0 && <p className="text-sm text-text-tertiary">{t("No attached Canvas files found. Other links remain in the instructions above.")}</p>}
      <ul className="divide-y divide-border-subtle">
        {materials.map(material => <li key={material.id} className="flex flex-wrap items-center justify-between gap-x-3 py-1.5">
          <div className="min-w-0 flex-1 text-sm">
            {material.status === "unavailable" ? (
              <p className="break-words text-text-secondary">{material.name}</p>
            ) : (
              <button type="button" onClick={() => onFile(material)} className="min-h-11 max-w-full break-words text-start text-accent underline underline-offset-4">{material.name}</button>
            )}
            {labels[material.status] && <p className="text-xs text-text-tertiary">{labels[material.status]}</p>}
          </div>
          {material.noteId && <a href={`/notes/${material.noteId}`} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center text-sm text-text-secondary underline underline-offset-4">{t("Open note")}</a>}
          {material.status === "unavailable" ? <CanvasLink url={material.url} /> : <DownloadLink query={query} file={material} />}
          {canImport && assignmentId && material.status === "imported" && material.pdfNoteId && (
            <FileExplanation key={`${assignmentId}:${material.pdfNoteId}:${refresh}`} assignmentId={assignmentId} noteId={material.pdfNoteId} />
          )}
        </li>)}
      </ul>
      {canImport && materials.some(material => material.status === "available") && !queued && <button type="button" disabled={saving || loading} onClick={() => void importMaterials()} className="min-h-11 rounded-radius-md bg-action px-4 text-sm text-on-action hover:bg-action-hover disabled:opacity-50">{saving ? t("Starting import...") : t("Import materials")}</button>}
      {queued && <p role="status" className="text-sm text-text-secondary">{t("Materials queued for import. You can close this assignment while they process. Refresh materials to check progress.")}</p>}
      {error && <p role="alert" className="text-sm text-error-700 dark:text-error-300">{t(error)}</p>}
    </section>
  );
}
