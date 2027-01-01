"use client";

import { useEffect, useRef, useState } from "react";
import useNoteTreeStore from "@/lib/notes/state/tree";
import type { ImportProblem } from "@/lib/ingestion/import-problem";

const EXTRACTION_PROBLEMS = ["unreadable", "too_large", "no_text"] as const satisfies ImportProblem[];

interface FileExtractionState {
  problem: ImportProblem | null;
  status: "none" | "pending" | "processing" | "done" | "failed";
  extractedNote: { id: string; title: string } | null;
  canRetry: boolean;
}

function parseFileExtraction(value: unknown): FileExtractionState | null {
  if (!value || typeof value !== "object") return null;
  const status = "status" in value ? value.status : null;
  if (
    status !== "none" &&
    status !== "pending" &&
    status !== "processing" &&
    status !== "done" &&
    status !== "failed"
  ) return null;
  const extracted = "extractedNote" in value ? value.extractedNote : null;
  const extractedNote =
    extracted &&
    typeof extracted === "object" &&
    "id" in extracted &&
    "title" in extracted &&
    typeof extracted.id === "string" &&
    typeof extracted.title === "string"
      ? { id: extracted.id, title: extracted.title }
      : null;
  const reported = "problem" in value ? value.problem : null;
  const problem = EXTRACTION_PROBLEMS.find((known) => known === reported) ?? null;
  return { status, extractedNote, problem, canRetry: "canRetry" in value && value.canRetry === true };
}

// a 4xx other than a timeout or rate limit means there is nothing to poll;
// anything else throws so the caller retries
async function readExtraction(
  noteId: string,
  signal: AbortSignal,
): Promise<{ gone: true } | { gone: false; extraction: FileExtractionState | null }> {
  const response = await fetch(
    `/api/ingestion-status?noteId=${encodeURIComponent(noteId)}`,
    { cache: "no-store", signal },
  );
  if (!response.ok) {
    if (
      response.status >= 400 &&
      response.status < 500 &&
      response.status !== 408 &&
      response.status !== 429
    ) {
      return { gone: true };
    }
    throw new Error(`Extraction status: ${response.status}`);
  }
  const payload: unknown = await response.json();
  return { gone: false, extraction: parseFileExtraction(payload) };
}

export function useFileExtraction(noteId?: string) {
  const [extraction, setExtraction] = useState<FileExtractionState | null>(null);
  const pollNow = useRef<() => Promise<void>>(async () => {});
  const previousExtractionStatus = useRef<FileExtractionState["status"] | null>(null);
  useEffect(() => {
    setExtraction(null);
    if (!noteId) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    previousExtractionStatus.current = null;

    const poll = async () => {
      const result = await readExtraction(noteId, controller.signal).catch(
        () => null,
      );
      if (!result) {
        if (!controller.signal.aborted) timer = setTimeout(poll, 4000);
        return;
      }
      if (result.gone) {
        if (!controller.signal.aborted) setExtraction(null);
        return;
      }
      const next = result.extraction;
      if (!next || controller.signal.aborted) return;

      if (
        next.status === "done" &&
        next.extractedNote &&
        previousExtractionStatus.current !== null &&
        previousExtractionStatus.current !== "done"
      ) {
        void useNoteTreeStore.getState().refreshTree().catch(() => {});
      }
      previousExtractionStatus.current = next.status;
      setExtraction(next);

      if (next.status === "pending" || next.status === "processing") {
        timer = setTimeout(poll, 4000);
      }
    };

    pollNow.current = poll;
    void poll();
    return () => {
      controller.abort();
      if (timer) clearTimeout(timer);
    };
  }, [noteId]);

  const retry = async (): Promise<"started" | "limited" | "failed"> => {
    const status = await fetch("/api/ingestion-status", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ noteId }),
    }).then((response) => response.status, () => 0);
    if (status !== 200) return status === 429 ? "limited" : "failed";
    await pollNow.current();
    return "started";
  };

  return { extraction, retry };
}
