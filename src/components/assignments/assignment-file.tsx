"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import { ArrowDownTrayIcon, ArrowLeftIcon } from "@heroicons/react/24/outline";
import { z } from "zod";
import { readPreview, type Preview } from "@/components/editor/attachment-viewer";
import useI18n from "@/lib/notes/hooks/use-i18n";

// pdfjs needs browser APIs as soon as it loads
const PDFViewer = dynamic(() => import("@/components/editor/pdf-viewer"), { ssr: false });

export interface AssignmentFile {
  id: string;
  name: string;
  /** set for the student's own submitted file */
  attempt?: number;
}

type View =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "pdf"; data: Uint8Array<ArrayBuffer> }
  | { kind: "image"; url: string }
  | { kind: "text"; preview: Preview }
  | { kind: "none" };

const failure = z.object({ error: z.string() });

export function fileEndpoint(query: string, file: AssignmentFile, download = false) {
  const params = new URLSearchParams(query);
  params.set("fileId", file.id);
  if (file.attempt) params.set("attempt", String(file.attempt));
  if (download) params.set("download", "1");
  return `/api/canvas/coursework/assignment/file?${params}`;
}

async function readView(response: Response): Promise<View> {
  if (!response.ok) {
    const body = failure.safeParse(await response.json().catch(() => null));
    return { kind: "error", message: body.success ? body.data.error : "Could not open this file. Try again." };
  }
  const type = response.headers.get("content-type")?.split(";")[0] ?? "";
  if (type === "application/pdf") return { kind: "pdf", data: new Uint8Array(await response.arrayBuffer()) };
  if (type.startsWith("image/")) return { kind: "image", url: URL.createObjectURL(await response.blob()) };
  if (type === "text/plain") return { kind: "text", preview: await readPreview(response) };
  await response.body?.cancel();
  return { kind: "none" };
}

export function DownloadLink({ query, file }: { query: string; file: AssignmentFile }) {
  const { t } = useI18n();
  return (
    <a
      href={fileEndpoint(query, file, true)}
      download={file.name}
      aria-label={`${t("attachment_viewer.download")}: ${file.name}`}
      title={t("attachment_viewer.download")}
      className="grid size-11 shrink-0 place-items-center rounded-radius-md text-text-secondary hover:bg-subtle"
    >
      <ArrowDownTrayIcon className="size-5" aria-hidden="true" />
    </a>
  );
}

export function AssignmentFileView({
  file,
  query,
  canvasUrl,
  onBack,
}: {
  file: AssignmentFile;
  query: string;
  canvasUrl: string;
  onBack: () => void;
}) {
  const { t } = useI18n();
  const back = useRef<HTMLButtonElement>(null);
  const [view, setView] = useState<View>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const endpoint = fileEndpoint(query, file);

  useEffect(() => back.current?.focus(), []);

  useEffect(() => {
    const controller = new AbortController();
    let imageUrl = "";
    void fetch(endpoint, { signal: controller.signal, cache: "no-store" })
      .then(readView)
      .catch((): View => ({ kind: "error", message: "Could not open this file. Try again." }))
      .then((next) => {
        if (next.kind === "image") imageUrl = next.url;
        if (controller.signal.aborted) URL.revokeObjectURL(imageUrl);
        else setView(next);
      });
    return () => {
      controller.abort();
      URL.revokeObjectURL(imageUrl);
    };
  }, [endpoint, attempt]);

  const preview = view.kind === "text" ? view.preview : null;
  const messages = {
    loading: t("Loading..."),
    error: t("Could not open this file. Try again."),
    binary: t("attachment_viewer.no_preview"),
    "too-large": t("attachment_viewer.too_large"),
  };
  let message = "";
  if (view.kind === "loading") message = messages.loading;
  else if (view.kind === "error") message = t(view.message);
  else if (view.kind === "none") message = messages.binary;
  else if (preview && preview.status !== "ready") message = messages[preview.status];
  else if (preview?.status === "ready" && !preview.text) message = t("attachment_viewer.empty");

  return (
    <div className="absolute inset-0 z-10 flex flex-col bg-surface-overlay">
      <div className="flex shrink-0 items-center gap-1 border-b border-border-subtle px-2 py-1.5">
        <button
          ref={back}
          type="button"
          onClick={onBack}
          className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-radius-md px-2 text-sm font-medium text-text-secondary hover:bg-subtle"
        >
          <ArrowLeftIcon className="size-5 rtl:rotate-180" aria-hidden="true" />
          {t("Back")}
        </button>
        <p title={file.name} className="min-w-0 flex-1 truncate text-center text-sm font-medium">
          {file.name}
        </p>
        <DownloadLink query={query} file={file} />
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {message ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-sm text-text-secondary">
            <p role={view.kind === "error" ? "alert" : "status"}>{message}</p>
            {view.kind === "error" && (
              <button
                type="button"
                onClick={() => {
                  setView({ kind: "loading" });
                  setAttempt((value) => value + 1);
                }}
                className="min-h-11 text-accent underline"
              >
                {t("Try again")}
              </button>
            )}
            {view.kind !== "loading" && <CanvasLink url={canvasUrl} />}
          </div>
        ) : view.kind === "pdf" ? (
          <PDFViewer file={{ fileId: endpoint, fileType: "pdf", title: file.name }} pane="B" data={view.data} />
        ) : view.kind === "image" ? (
          <img src={view.url} alt={file.name} className="mx-auto max-w-full p-4" />
        ) : preview?.status === "ready" ? (
          <pre
            aria-label={t("attachment_viewer.content")}
            tabIndex={0}
            className="h-full overflow-auto p-4 font-mono text-sm leading-relaxed sm:p-6"
          >
            {preview.text}
          </pre>
        ) : null}
      </div>
    </div>
  );
}

export function CanvasLink({ url }: { url: string }) {
  const { t } = useI18n();
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="flex min-h-11 flex-col justify-center text-xs text-text-secondary hover:text-text"
    >
      <span className="underline underline-offset-2">{t("Open in Canvas")}</span>
      <span>{t("Canvas may ask you to sign in.")}</span>
    </a>
  );
}
