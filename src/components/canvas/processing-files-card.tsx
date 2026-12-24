"use client";

import { useEffect, useState } from "react";
import { z } from "zod";
import {
  CANVAS_IMPORT_STATUSES,
  isFailedCanvasImport,
  type CanvasImportStatus,
} from "@/lib/canvas/import-state";
import useI18n from "@/lib/notes/hooks/use-i18n";
import { serverEventsConnected, subscribeServerEvents } from "@/lib/server-events/client";
import { createPoller } from "@/lib/server-events/poller";

const statusSchema = z.object({
  pollIntervalMs: z.number().optional(),
  activeJob: z.object({ jobId: z.string() }).nullable().optional(),
  recentLogs: z
    .array(
      z.object({
        filename: z.string().nullable(),
        status: z.enum(CANVAS_IMPORT_STATUSES),
        noteId: z.string().nullable().optional(),
      }),
    )
    .optional(),
});

const MAX_ROWS = 8;

// failed files show their own label instead of a stage
const STAGE_BY_STATUS: Record<CanvasImportStatus, number> = {
  pending: 0,
  pending_retry: 0,
  pending_cache: 0,
  downloading: 1,
  processing: 1,
  pending_extract: 2,
  pending_marker: 2,
  indexing: 3,
  complete: 4,
  error: 0,
  forbidden: 0,
  cancelled: 0,
};

interface Row {
  key: string;
  filename: string;
  stage: number;
  failed: boolean;
}

const isInFlight = (row: Row) => !row.failed && row.stage < 4;

// the "Processing N files" table from the Atlas states mockup, fed by the
// existing canvas status route. it only shows while an import is running
export default function ProcessingFilesCard() {
  const { t } = useI18n();
  const [rows, setRows] = useState<Row[]>([]);

  useEffect(() => {
    const request = new AbortController();
    const poller = createPoller(async () => {
      const parsed = await fetch("/api/canvas/status", { cache: "no-store", signal: request.signal })
        .then(async (response) => (response.ok ? statusSchema.safeParse(await response.json()) : null))
        .catch(() => null);
      if (request.signal.aborted || !parsed?.success) return null;
      const active = Boolean(parsed.data.activeJob);
      const next = active
        ? (parsed.data.recentLogs ?? [])
            .filter((log) => log.filename)
            .map((log, index) => ({
              key: `${log.noteId ?? log.filename}-${index}`,
              filename: log.filename ?? "",
              stage: STAGE_BY_STATUS[log.status],
              failed: isFailedCanvasImport(log.status),
            }))
        : [];
      setRows(next);
      if (!active) return null;
      // with events on, each file's progress nudges a load, so it only polls without them
      return serverEventsConnected() ? null : Math.max(2000, parsed.data.pollIntervalMs ?? 4000);
    }, 1_500);
    const unsubscribe = subscribeServerEvents((event) => {
      if (event.type === "jobs" || event.type === "resync") poller.nudge();
    });
    return () => {
      request.abort();
      poller.stop();
      unsubscribe();
    };
  }, []);

  const inFlight = rows.filter(isInFlight);
  if (inFlight.length === 0) return null;
  // finished files must not push the ones still running out of the table
  const visible = [...inFlight, ...rows.filter((row) => !isInFlight(row))].slice(0, MAX_ROWS);

  const stages = [t("Upload"), t("OCR"), t("Embedding"), t("Ready")];
  const statusLabel = (row: Row) =>
    row.failed
      ? t("Failed")
      : [t("Queued"), t("Uploading"), t("OCR"), t("Embedding"), t("Ready")][row.stage];

  return (
    <section className="w-full max-w-3xl rounded-radius-xl border border-border bg-surface">
      <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border-subtle px-5 py-3">
        <h2 className="text-sm font-semibold text-text">
          {t("Processing {count} files", { count: inFlight.length })}
        </h2>
        <p className="text-xs text-text-secondary">{t("You can keep working while these finish.")}</p>
      </header>
      <table className="w-full table-fixed text-sm">
        <thead>
          <tr className="text-left text-xs text-text-tertiary">
            <th className="w-[34%] px-5 py-2 font-normal">{t("File")}</th>
            {stages.map((stage) => (
              <th key={stage} className="px-1.5 py-2 font-normal">{stage}</th>
            ))}
            <th className="w-[18%] px-5 py-2 text-right font-normal">{t("Status")}</th>
          </tr>
        </thead>
        <tbody>
          {visible.map((row) => (
            <tr key={row.key} className="border-t border-border-subtle">
              <td className="truncate px-5 py-2.5 text-text">{row.filename}</td>
              {stages.map((stage, index) => (
                <td key={stage} className="px-1.5 py-2.5">
                  <span
                    aria-hidden="true"
                    className={`block h-1.5 rounded-full ${
                      row.failed
                        ? "bg-error-500/40"
                        : index < row.stage
                          ? "bg-accent"
                          : index === row.stage && row.stage < 4
                            ? "animate-pulse bg-accent/50"
                            : "bg-subtle-hover"
                    }`}
                  />
                </td>
              ))}
              <td
                className={`px-5 py-2.5 text-right text-xs ${
                  row.failed ? "text-error-700 dark:text-error-300" : row.stage === 4 ? "text-success-700 dark:text-success-400" : "text-text-secondary"
                }`}
              >
                {statusLabel(row)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
