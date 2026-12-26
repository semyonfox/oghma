"use client";

import { useState } from "react";
import useI18n from "@/lib/notes/hooks/use-i18n";
import {
  ChevronDownIcon,
  LogStatus,
  formatTime,
  relativeTime,
} from "./canvas-helpers";
import {
  errorTextClass,
  successTextClass,
  warningTextClass,
} from "../settings-utils";
import { toFriendlyCanvasLogMessage } from "@/lib/friendly-errors";
import { importProblem } from "@/lib/ingestion/import-problem";

type Progress = { percent: number; completed: number; total: number; restrictedCourses?: number };
type ImportSummary = { imported: number; forbidden: number; failed: number; skipped: number };
type Log = {
  status?: string;
  filename?: string;
  errorMessage?: string | null;
  updatedAt?: string;
  courseSection?: boolean;
};

export default function CanvasProgressPanel({
  isImporting,
  isDiscovering,
  isSyncing,
  progress,
  importSummary,
  recentLogs,
  markerColdStarting,
  estimatedSecsRemaining, discovery, terminalStatus, jobStatus,
}: {
  isImporting: boolean;
  isDiscovering: boolean;
  isSyncing: boolean;
  progress: Progress | null;
  importSummary: ImportSummary | null;
  recentLogs: Log[];
  markerColdStarting: boolean;
  estimatedSecsRemaining: number | null;
  terminalStatus?: string | null;
  jobStatus?: string;
  discovery?: { completedCourses: number; totalCourses: number; stage: string; filesFound: number; skippedCourses?: string[]; skippedFolders?: string[] } | null;
}) {
  const { t } = useI18n();
  const [logsSuccessOpen, setLogsSuccessOpen] = useState(false);
  const [logsFailedOpen, setLogsFailedOpen] = useState(true);

  if (!progress) return null;

  const skippedFolders = [...(discovery?.skippedCourses ?? []), ...(discovery?.skippedFolders ?? [])];
  const isTerminalFailure =
    !isImporting &&
    Boolean(
      importSummary &&
        importSummary.imported === 0 &&
        importSummary.failed > 0,
    );
  const terminalBarColor = terminalStatus === "cancelled" ? "bg-text-tertiary" : importSummary?.failed
    ? "bg-error-500"
    : importSummary?.forbidden
      ? "bg-warning-500"
      : "bg-success-500";

  const LogRow = ({ log }: { log: Log }) => (
    <div
      className={`flex items-start gap-2 px-4 py-1 border-b border-border-subtle last:border-0 ${
        log.status === "forbidden"
          ? "bg-warning-500/5"
          : log.status === "error"
            ? "bg-error-500/5"
            : ""
      }`}
    >
      <div className="flex-1 min-w-0 text-text-tertiary">
        <span className="block truncate" title={log.filename ?? ""}>{log.filename}</span>
        <LogStatus status={log.status} t={t} />
        {log.errorMessage && (
          <span className={`block font-sans ${log.status === "complete" ? warningTextClass : errorTextClass}`} title={log.errorMessage}>
            {toFriendlyCanvasLogMessage(log.errorMessage, log.courseSection)}
          </span>
        )}
      </div>
      <span className="shrink-0 text-text-tertiary">
        {relativeTime(log.updatedAt ?? new Date(), t)}
      </span>
    </div>
  );

  const successLogs = recentLogs.filter((l) => l.status === "complete");
  const failedLogs = recentLogs.filter(
    (l) => l.status === "error" || (!l.courseSection && (l.status === "forbidden" || l.status === "cancelled")),
  );
  const noTextCount = successLogs.filter((log) => importProblem(log.errorMessage) === "no_text").length;
  const restrictedCourses = progress.restrictedCourses ?? 0;
  const activeLogs = recentLogs.filter(
    (l) =>
      l.status === "pending" ||
      l.status === "downloading" ||
      l.status === "processing" ||
      l.status === "pending_extract" ||
      l.status === "indexing" ||
      l.status === "pending_marker" ||
      l.status === "pending_retry" || l.status === "pending_cache",
  );

  return (
    <div className="overflow-hidden rounded-radius-lg border border-border bg-surface">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="flex items-center gap-2">
          {isImporting && (
            <span aria-hidden="true" className="inline-block size-3.5 shrink-0 rounded-full border-2 border-accent/30 border-t-accent delayed-spin" />
          )}
          <span className="text-sm font-medium text-text-secondary">
            {isImporting
              ? jobStatus === "queued" ? t("Queued")
                : isDiscovering ? t("Finding files...")
                : `${isSyncing ? t("Checking for updates...") : t("Importing...")} (${progress.completed}/${progress.total || "?"})`
              : terminalStatus === "cancelled" ? t("Import stopped")
                : terminalStatus === "failed" || (isTerminalFailure && terminalStatus !== "complete") ? t("Import failed")
                : (skippedFolders.length || restrictedCourses > 0 || (importSummary && (importSummary.failed > 0 || importSummary.forbidden > 0)))
                  ? t("Completed with issues") : t("Import complete")}
          </span>
        </div>
        <div className="flex items-center gap-3">
          {isImporting && !isDiscovering && estimatedSecsRemaining != null && (
            <span className="text-xs text-text-tertiary tabular-nums">
              {t("{time} left", {
                time: formatTime(estimatedSecsRemaining),
              })}
            </span>
          )}
          {importSummary && !isImporting && (
            <div className="flex items-center gap-2 text-xs tabular-nums">
              {importSummary.imported > 0 && (
                <span className={successTextClass}>
                  {t("{count} imported", { count: importSummary.imported })}
                </span>
              )}
              {importSummary.forbidden > 0 && (
                <span className={warningTextClass}>
                  {t("{count} restricted", {
                    count: importSummary.forbidden,
                  })}
                </span>
              )}
              {importSummary.failed > 0 && (
                <span className={errorTextClass}>
                  {t("{count} failed", { count: importSummary.failed })}
                </span>
              )}
            </div>
          )}
          <span className="text-sm tabular-nums font-semibold text-text-secondary">
            {!isDiscovering && (isImporting || terminalStatus === "complete" || !terminalStatus) && `${progress.percent ?? 0}%`}
          </span>
        </div>
      </div>

      {isImporting && (
        <p className="px-4 pb-3 text-xs text-text-tertiary" role="status">
          {jobStatus === "queued" ? t("Canvas files will be checked when a worker is available.")
            : t("You can leave this page. The import continues in the background.")}
        </p>
      )}

      {isImporting && failedLogs.length > 0 && !isDiscovering && (
        <p className={`px-4 pb-3 text-xs ${warningTextClass}`} role="status">
          {t("One failed or restricted file does not stop the other files.")}
        </p>
      )}

      {noTextCount > 0 && !isDiscovering && (
        <p className={`px-4 pb-3 text-xs ${warningTextClass}`} role="status">
          {t("Imported files with no readable text: {count}. You can open them, but search and AI can't use them.", { count: noTextCount })}
        </p>
      )}

      {restrictedCourses > 0 && !isDiscovering && (
        <p className="px-4 pb-3 text-xs text-text-tertiary">
          {t("Canvas hides some sections, like Files, in {count} of your courses. Everything else in those courses was still checked.", { count: restrictedCourses })}
        </p>
      )}

      {Boolean(skippedFolders.length) && (
        <p className={`px-4 py-3 text-xs ${warningTextClass}`} role="status">
          {t("Some Canvas folders were skipped because they are in Trash. Restore them to include them in a future import.")}
          {" "}{skippedFolders.join(", ")}
        </p>
      )}

      {isImporting && isDiscovering && jobStatus !== "queued" && discovery && (
        <div className="space-y-2 px-4 pb-4 text-sm text-text-secondary" role="status" aria-atomic="true">
          <p>
            {discovery.stage === "modules" ? t("Checking modules") : discovery.stage === "assignments"
              ? t("Checking assignments") : discovery.stage === "files" ? t("Checking files") : t("Finding files...")}
          </p>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums">
            <span>{t("{completed} of {total} courses checked", { completed: discovery.completedCourses, total: discovery.totalCourses })}</span>
            <span>{t("{count} files found", { count: discovery.filesFound })}</span>
          </div>
        </div>
      )}
      {importSummary && importSummary.skipped > 0 && <p className="px-4 pb-3 text-xs text-text-secondary">
        {t("{count} stopped", { count: importSummary.skipped })}
      </p>}
      {/* File progress is only measurable after discovery. */}
      {!isDiscovering && (
        <div className="h-1.5 w-full bg-subtle overflow-hidden">
          <div
            className={`h-full w-full origin-left transition-[scale] duration-150 ease-out rtl:origin-right ${isImporting ? "bg-accent" : terminalBarColor}`}
            style={{ scale: `${(progress.percent ?? 0) / 100} 1` }}
          />
        </div>
      )}

      {isImporting && markerColdStarting && (
        <div className="border-t border-warning-200 bg-warning-50 px-4 py-2 text-xs text-warning-800 dark:border-warning-500/20 dark:bg-warning-500/10 dark:text-warning-300">
          {t(
            "Canvas import is warming up the document processor. The first files can take a few minutes.",
          )}
        </div>
      )}

      {recentLogs.length > 0 && (
        <div className="border-t border-border-subtle divide-y divide-border-subtle/50">
          {activeLogs.length > 0 && (
            <div className="font-mono text-xs bg-subtle">
              {activeLogs.map((log, i) => (
                <LogRow key={i} log={log} />
              ))}
            </div>
          )}

          {failedLogs.length > 0 && (
            <div>
              <button
                type="button"
                onClick={() => setLogsFailedOpen((o) => !o)}
                className="w-full flex items-center justify-between px-4 py-2 hover:bg-subtle transition-colors"
              >
                <span className={`text-xs font-medium ${errorTextClass}`}>
                  {t("Failed / Restricted")} ({failedLogs.length})
                </span>
                <ChevronDownIcon
                  className="size-3.5 text-text-tertiary"
                  open={logsFailedOpen}
                />
              </button>
              {logsFailedOpen && (
                <div className="max-h-40 overflow-y-auto font-mono text-xs bg-subtle">
                  {failedLogs.map((log, i) => (
                    <LogRow key={i} log={log} />
                  ))}
                </div>
              )}
            </div>
          )}

          {successLogs.length > 0 && (
            <div>
              <button
                type="button"
                onClick={() => setLogsSuccessOpen((o) => !o)}
                className="w-full flex items-center justify-between px-4 py-2 hover:bg-subtle transition-colors"
              >
                <span className={`text-xs font-medium ${successTextClass}`}>
                  {t("Imported")} ({successLogs.length})
                </span>
                <ChevronDownIcon
                  className="size-3.5 text-text-tertiary"
                  open={logsSuccessOpen}
                />
              </button>
              {logsSuccessOpen && (
                <div className="max-h-40 overflow-y-auto font-mono text-xs bg-subtle">
                  {successLogs.map((log, i) => (
                    <LogRow key={i} log={log} />
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
