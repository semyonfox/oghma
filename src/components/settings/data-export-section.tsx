"use client";

import { settingRow } from "@/lib/settings/sections";
import { userMessage } from "@/lib/user-message";
import { type ChangeEvent, useState, useEffect } from "react";
import { toast } from "sonner";
import CalendarSubscription from "@/components/calendar/calendar-subscription";
import useI18n from "@/lib/notes/hooks/use-i18n";
import {
  cn,
  errorNoticeClass,
  errorTextClass,
  readResponseError,
  saveBtnClass,
  secondaryBtnClass,
  successNoticeClass,
  warningNoticeClass,
} from "./settings-utils";
import VaultImportPreview, { TooLargeFiles } from "./vault-import-preview";
import { SettingsCard, SettingsCardBody } from "./settings-card";
import { type PollingJobData, type PreviewFile, type TooLargeFile, usePollingJob } from "@/lib/hooks/use-polling-job";

type ExportStatus = "uploading" | "processing" | "complete" | "failed" | "cancelled";
type ImportStatus = ExportStatus | "checking" | "ready";
type Progress = { completed: number; total: number; percent?: number };

export default function DataExportSection() {
  const { t } = useI18n();

  const [importStatus, setImportStatus] = useState<ImportStatus | null>(null);
  const [importPreview, setImportPreview] = useState<PreviewFile[]>([]);
  const [importTooLarge, setImportTooLarge] = useState<TooLargeFile[]>([]);
  const [importCanUndo, setImportCanUndo] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const [importProgress, setImportProgress] = useState<Progress | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [importJobId, setImportJobId] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [importCancelRequested, setImportCancelRequested] = useState(false);
  const [exportStatus, setExportStatus] = useState<ExportStatus | null>(null);
  const [exportJobId, setExportJobId] = useState<string | null>(null);
  const [exportDownloadUrl, setExportDownloadUrl] = useState<string | null>(null);
  const [exportProgress, setExportProgress] = useState<Progress | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportCancelRequested, setExportCancelRequested] = useState(false);
  const [jobsUnavailable, setJobsUnavailable] = useState(false);
  const [jobsAttempt, setJobsAttempt] = useState(0);

  async function handleVaultImport(e: ChangeEvent<HTMLInputElement>) {
    const input = e.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".zip")) {
      toast.error(t("Please select a .zip file"));
      input.value = "";
      return;
    }

    const run = async () => {
      setImportStatus("uploading");
      setImportTooLarge([]);
      setImportCanUndo(false);
      setImportProgress(null);
      setUploadProgress(0);
      setImportError(null);

      const presignRes = await fetch("/api/vault/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: file.name, contentLength: file.size }),
      });
      if (!presignRes.ok) {
        throw new Error(
          await readResponseError(presignRes, t("Failed to get upload URL")),
        );
      }
      const { uploadUrl, s3Key, contentLength } = await presignRes.json();

      await new Promise<void>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open("PUT", uploadUrl, true);
        xhr.setRequestHeader("Content-Type", "application/zip");
        xhr.setRequestHeader("x-amz-meta-expected-size", String(contentLength));
        xhr.upload.onprogress = (evt) => {
          if (evt.lengthComputable) {
            setUploadProgress(Math.round((evt.loaded / evt.total) * 100));
          }
        };
        xhr.onload = () =>
          xhr.status < 400
            ? resolve()
            : reject(new Error(t("Upload failed")));
        xhr.onerror = () => reject(new Error(t("Upload failed")));
        xhr.send(file);
      });

      setImportStatus("checking");
      setUploadProgress(100);

      async function startImport(force = false) {
        const startRes = await fetch("/api/vault/import/start", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(force ? { s3Key, force: true } : { s3Key }),
        });

        if (startRes.status === 409) {
          setImportStatus(null);
          const ok = confirm(
            t("An import is already in progress. Cancel it and start a new one?"),
          );
          if (!ok) return null;
          return startImport(true);
        }

        if (!startRes.ok) {
          throw new Error(
            await readResponseError(startRes, t("Failed to start import")),
          );
        }
        return startRes.json();
      }

      const result = await startImport();
      if (!result) return;
      const { jobId } = result;
      // a confirmed replacement went through the 409 branch, which cleared the status
      setImportStatus("checking");
      setImportJobId(jobId);
    };
    await run()
      .catch((err: unknown) => {
        console.error("Vault import failed:", err);
        setImportStatus("failed");
        const message = userMessage(err, t("Import failed"));
        setImportError(message);
        toast.error(message);
      })
      .finally(() => {
        input.value = "";
      });
  }

  async function handleVaultExport() {
    // a running export answers 409; confirming replaces it with a forced export
    const run = async () => {
      let force = false;
      while (true) {
        setExportStatus("processing");
        setExportDownloadUrl(null);
        setExportError(null);

        const url = force ? "/api/vault/export?force=true" : "/api/vault/export";
        const res = await fetch(url, { method: "POST" });

        if (res.status === 409) {
          setExportStatus(null);
          await res.json();
          const ok = confirm(
            t("An export is already in progress. Cancel it and start a new one?"),
          );
          if (!ok) return;
          force = true;
          continue;
        }

        if (!res.ok) {
          throw new Error(
            await readResponseError(res, t("Failed to start export")),
          );
        }
        const { jobId } = await res.json();
        setExportJobId(jobId);

        toast.success(t("Export started! We'll notify you when it's ready."));
        return;
      }
    };
    await run()
      .catch((err: unknown) => {
        console.error("Vault export failed:", err);
        setExportStatus("failed");
        const message = userMessage(err, t("Export failed"));
        setExportError(message);
        toast.error(message);
      });
  }

  async function cancelVaultJob(jobId: string) {
    const response = await fetch(`/api/vault/jobs/${jobId}/cancel`, {
      method: "DELETE",
    });
    if (!response.ok) {
      throw new Error("cancel failed");
    }
  }

  async function handleConfirmImport() {
    if (!importJobId) return;
    setImportBusy(true);
    const run = async () => {
      const response = await fetch(`/api/vault/jobs/${importJobId}/confirm`, { method: "POST" });
      if (!response.ok) throw new Error(await readResponseError(response, t("Failed to start import")));
      setImportError(null);
      setImportProgress(null);
      setImportStatus("processing");
      toast.success(t("Import started! Processing your vault..."));
    };
    await run()
      .catch((err: unknown) => {
        toast.error(err instanceof Error ? err.message : t("Failed to start import"));
      })
      .finally(() => setImportBusy(false));
  }

  async function handleDismissPreview() {
    if (!importJobId) return;
    setImportBusy(true);
    await cancelVaultJob(importJobId)
      .then(() => {
        setImportStatus(null);
        setImportError(null);
        // brings back the undo button of the import before this one
        setJobsAttempt((value) => value + 1);
      })
      .catch(() => toast.error(t("Failed to cancel import")))
      .finally(() => setImportBusy(false));
  }

  async function handleUndoImport() {
    if (!importJobId) return;
    if (!confirm(t("Move everything this import added to Trash? Files you have edited stay."))) return;
    setImportBusy(true);
    const run = async () => {
      const response = await fetch(`/api/vault/jobs/${importJobId}/undo`, { method: "POST" });
      if (!response.ok) throw new Error(await readResponseError(response, t("Couldn't undo the import")));
      const { removed, kept } = await response.json();
      setImportCanUndo(false);
      setImportStatus(null);
      setImportError(null);
      toast.success(t("Import undone. Moved to Trash: {removed}. Kept: {kept}.", { removed, kept }));
    };
    await run()
      .catch((err: unknown) => {
        toast.error(err instanceof Error ? err.message : t("Couldn't undo the import"));
      })
      .finally(() => setImportBusy(false));
  }

  async function handleCancelImport() {
    if (!importJobId) return;
    if (!confirm(t("Stop this import? Files processed so far will remain."))) return;
    setImportCancelRequested(true);
    const run = async () => {
      await cancelVaultJob(importJobId);
      toast.info(t("Import cancellation requested. Stopping after current file..."));
    };
    await run()
      .catch(() => {
        setImportCancelRequested(false);
        toast.error(t("Failed to cancel import"));
      });
  }

  async function handleCancelExport() {
    if (!exportJobId) return;
    if (!confirm(t("Stop this export?"))) return;
    setExportCancelRequested(true);
    const run = async () => {
      await cancelVaultJob(exportJobId);
      toast.info(t("Export cancellation requested. Stopping after current file..."));
    };
    await run()
      .catch(() => {
        setExportCancelRequested(false);
        toast.error(t("Failed to cancel export"));
      });
  }

  const importWorking = importStatus === "uploading" || importStatus === "checking" || importStatus === "processing";

  const importPollingActive =
    !!importJobId && (importStatus === "checking" || importStatus === "processing");

  const handleImportPollData = (data: PollingJobData) => {
    const { job, progress } = data;
    if (!job) {
      // the job row is gone (Clear Vault deletes it), so there is nothing left to watch
      setImportStatus(null);
      setImportCancelRequested(false);
      return true;
    }
    setImportCanUndo(Boolean(data.canUndo));
    setImportTooLarge(data.tooLarge ?? []);
    if (job.status === "ready") {
      setImportStatus("ready");
      setImportPreview(data.preview ?? []);
      setImportError(job.error || null);
      return true;
    }
    if (job.status === "complete") {
      setImportStatus("complete");
      setImportError(job.error || null);
      if (progress) setImportProgress(progress);
      setImportCancelRequested(false);
      toast.success(t("Vault import complete!"));
      return true;
    }
    if (job.status === "cancelled") {
      setImportStatus("cancelled");
      if (progress) setImportProgress(progress);
      setImportCancelRequested(false);
      toast.info(t("Import cancelled."));
      return true;
    }
    if (job.status === "failed") {
      setImportStatus("failed");
      setImportCancelRequested(false);
      const message = job.error || t("Import failed");
      setImportError(message);
      toast.error(message);
      return true;
    }
    if (progress) {
      setImportProgress(progress);
    }
    return false;
  };

  usePollingJob({
    url: "/api/vault/status?type=vault-import",
    interval: 3000,
    enabled: importPollingActive,
    onData: handleImportPollData,
  });

  const exportPollingActive =
    !!exportJobId &&
    exportStatus !== "complete" &&
    exportStatus !== "failed" &&
    exportStatus !== "cancelled";

  const handleExportPollData = (data: PollingJobData) => {
    const { job, downloadUrl, progress } = data;
    if (!job) {
      setExportStatus(null);
      setExportJobId(null);
      setExportCancelRequested(false);
      return true;
    }
    if (job.status === "complete") {
      // no link means the archive already expired, so there is nothing to offer
      setExportStatus(downloadUrl ? "complete" : null);
      if (!downloadUrl) setExportJobId(null);
      setExportDownloadUrl(downloadUrl ?? null);
      if (progress) setExportProgress(progress);
      setExportCancelRequested(false);
      if (downloadUrl) toast.success(t("Vault export ready!"));
      return true;
    }
    if (job.status === "cancelled") {
      setExportStatus("cancelled");
      if (progress) setExportProgress(progress);
      setExportCancelRequested(false);
      toast.info(t("Export cancelled."));
      return true;
    }
    if (job.status === "failed") {
      setExportStatus("failed");
      setExportCancelRequested(false);
      const message = job.error || t("Export failed");
      setExportError(message);
      toast.error(message);
      return true;
    }
    if (progress) {
      setExportProgress(progress);
    }
    return false;
  };

  usePollingJob({
    url: "/api/vault/status?type=vault-export",
    interval: 3000,
    enabled: exportPollingActive,
    onData: handleExportPollData,
  });

  useEffect(() => {
    let cancelled = false;
    async function checkExistingJobs() {
      setJobsUnavailable(false);
      const run = async () => {
        const [importRes, exportRes] = await Promise.all([
          fetch("/api/vault/status?type=vault-import"),
          fetch("/api/vault/status?type=vault-export"),
        ]);
        if (cancelled) return;
        if (!importRes.ok || !exportRes.ok) setJobsUnavailable(true);
        if (importRes.ok) {
          const { job, progress, preview, tooLarge, canUndo } = await importRes.json();
          if (job) setImportJobId(job.jobId);
          setImportCanUndo(Boolean(canUndo));
          setImportTooLarge(tooLarge ?? []);
          if (job?.status === "ready") {
            setImportStatus("ready");
            setImportPreview(preview ?? []);
            setImportError(job.error || null);
          } else if (job && ["queued", "processing"].includes(job.status)) {
            setImportStatus("processing");
            setImportProgress(progress ?? null);
            setImportCancelRequested(Boolean(job.cancelRequested));
            // an old successful import isn't news, so only a failure or files left out are restored
          } else if (job?.status === "failed" || (job?.status === "complete" && (job.error || tooLarge?.length))) {
            setImportStatus(job.status);
            setImportError(job.error || null);
            setImportProgress(progress ?? null);
          }
        }
        if (exportRes.ok) {
          const { job, downloadUrl, progress } = await exportRes.json();
          if (job && ["queued", "processing"].includes(job.status)) {
            setExportStatus("processing");
            setExportJobId(job.jobId);
            setExportProgress(progress ?? null);
            setExportCancelRequested(Boolean(job.cancelRequested));
          } else if (job?.status === "complete" && downloadUrl) {
            setExportStatus("complete");
            setExportDownloadUrl(downloadUrl);
            setExportProgress(progress ?? null);
          } else if (job?.status === "failed") {
            setExportStatus("failed");
            setExportError(job.error || null);
          }
        }
      };
      await run()
        .catch(() => {
          if (!cancelled) setJobsUnavailable(true);
        });
    }
    void checkExistingJobs();
    return () => {
      cancelled = true;
    };
  }, [jobsAttempt]);

  return (
    <SettingsCard
      id="data"
      title={t("Data & Export")}
      description={t("Import or export your notes in various formats.")}
    >
      <SettingsCardBody className="divide-y divide-border-subtle py-0">
          {jobsUnavailable && (
            <div className="flex flex-wrap items-center gap-3 py-4" role="alert">
              <p className={`text-sm ${errorTextClass}`}>{t("Couldn't check your export or import.")}</p>
              <button
                type="button"
                onClick={() => setJobsAttempt((value) => value + 1)}
                className="min-h-11 rounded-radius-md px-2 text-sm font-semibold text-accent hover:bg-subtle"
              >
                {t("Try again")}
              </button>
            </div>
          )}
          <div {...settingRow("import")} className="py-5">
            <h3 className="text-sm/6 font-medium text-text">
              {t("Import Notes")}
            </h3>
            <p className="text-xs text-text-tertiary mb-3">
              {t(
                "Upload a .zip file to import folders and notes. Supports PDF, DOCX, Markdown, and more. Max 10GB.",
              )}
            </p>

            {importStatus === "uploading" && (
              <div className="mb-4">
                <div className="flex items-center justify-between text-sm text-text-secondary mb-1">
                  <span>{t("Uploading...")}</span>
                  <span>{uploadProgress}%</span>
                </div>
                <div
                  className="w-full bg-subtle rounded-full h-2"
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={uploadProgress}
                  aria-label={t("Uploading...")}
                >
                  <div
                    className="bg-accent h-2 rounded-full w-full origin-left transition-[scale] duration-150 ease-out rtl:origin-right"
                    style={{ scale: `${uploadProgress / 100} 1` }}
                  />
                </div>
              </div>
            )}

            {importStatus === "checking" && (
              <p role="status" className="mb-4 text-sm text-text-secondary">{t("Checking your files...")}</p>
            )}

            {importStatus === "ready" && (
              <VaultImportPreview
                files={importPreview}
                tooLarge={importTooLarge}
                busy={importBusy}
                onImport={() => void handleConfirmImport()}
                onCancel={() => void handleDismissPreview()}
              />
            )}

            {importStatus === "processing" && (
              <div className="mb-4">
                <div className="flex items-center justify-between text-sm text-text-secondary mb-1">
                  <span>
                    {importProgress
                      ? importProgress.total > 0
                        ? `${t("Processing")} ${importProgress.completed}/${importProgress.total} ${t("files")}...`
                        : `${t("Processing")} ${importProgress.completed} ${t("files")}...`
                      : t("Processing...")}
                  </span>
                  {importProgress?.percent != null && (
                    <span>{importProgress.percent}%</span>
                  )}
                </div>
                <div
                  className="w-full bg-subtle rounded-full h-2"
                  role="progressbar"
                  aria-valuemin={0}
                  aria-label={t("Processing...")}
                  aria-valuemax={importProgress && importProgress.total > 0 ? importProgress.total : 100}
                  aria-valuenow={importProgress ? (importProgress.total > 0 ? importProgress.completed : (importProgress.percent ?? 0)) : 0}
                >
                  <div
                    className="bg-accent h-2 rounded-full w-full origin-left transition-[scale] duration-150 ease-out rtl:origin-right"
                    style={{
                      scale: `${(importProgress?.percent ?? 0) / 100} 1`,
                    }}
                  />
                </div>
              </div>
            )}

            {importStatus === "complete" && (
              <div role="status" className={`mb-4 ${successNoticeClass}`}>
                {t("Import complete!")}
                {importProgress &&
                  ` ${t("Files processed: {count}", { count: importProgress.completed })}`}
              </div>
            )}

            {(importStatus === "complete" || importStatus === "ready") && importError && (
              <div role="alert" className={`mb-4 break-words ${warningNoticeClass}`}>
                {importError}
              </div>
            )}

            {importStatus === "failed" && (
              <div role="alert" className={`mb-4 ${errorNoticeClass}`}>
                {importError || t("Import failed. Please try again.")}
              </div>
            )}

            {(importStatus === "complete" || importStatus === "failed" || importStatus === "cancelled") && (
              <TooLargeFiles files={importTooLarge} />
            )}

            <div className="flex items-center gap-3">
              <input
                type="file"
                accept=".zip"
                onChange={handleVaultImport}
                disabled={
                  importWorking
                }
                // sr-only rather than hidden keeps the input in the tab order
                className="peer sr-only"
                id="vault-import-file"
              />
              <label
                htmlFor="vault-import-file"
                className={cn(
                  secondaryBtnClass,
                  "cursor-pointer peer-focus-visible:ring-2 peer-focus-visible:ring-accent/50",
                  importWorking
                    ? "opacity-50 cursor-not-allowed"
                    : "",
                )}
              >
                {importStatus === "uploading"
                  ? t("Uploading...")
                  : importWorking
                    ? t("Processing...")
                    : t("Select .zip file")}
              </label>
              {importCanUndo && importStatus !== "uploading" && (
                <button
                  type="button"
                  disabled={importBusy}
                  onClick={() => void handleUndoImport()}
                  className={secondaryBtnClass}
                >
                  {t("Undo this import")}
                </button>
              )}
              {(importStatus === "processing" || importStatus === "checking") && (
                <button
                  type="button"
                  onClick={handleCancelImport}
                  disabled={importCancelRequested}
                  className={cn(
                    secondaryBtnClass,
                    importCancelRequested ? "opacity-50 cursor-not-allowed" : "",
                  )}
                >
                  {importCancelRequested ? t("Cancelling...") : t("Cancel")}
                </button>
              )}
            </div>
          </div>

          <div {...settingRow("export")} className="py-5">
            <h3 className="text-sm/6 font-medium text-text">
              {t("Export Notes")}
            </h3>
            <p className="text-xs text-text-tertiary mb-3">
              {t("Download all your notes and files as a zip archive.")}
            </p>

            {exportStatus === "processing" && (
              <div className="mb-4">
                <div className="flex items-center justify-between text-sm text-text-secondary mb-1">
                  <span>
                    {exportProgress
                      ? `${t("Exporting")} ${exportProgress.completed}/${exportProgress.total} ${t("files")}...`
                      : t("Generating export... This may take a few minutes.")}
                  </span>
                  {exportProgress?.percent != null && (
                    <span>{exportProgress.percent}%</span>
                  )}
                </div>
                <div
                  className="w-full bg-subtle rounded-full h-2"
                  role="progressbar"
                  aria-valuemin={0}
                  aria-label={t("Exporting")}
                  aria-valuemax={exportProgress && exportProgress.total > 0 ? exportProgress.total : 100}
                  aria-valuenow={exportProgress ? (exportProgress.total > 0 ? exportProgress.completed : (exportProgress.percent ?? 0)) : 0}
                >
                  <div
                    className="bg-accent h-2 rounded-full w-full origin-left transition-[scale] duration-150 ease-out rtl:origin-right"
                    style={{
                      scale: `${(exportProgress?.percent ?? 0) / 100} 1`,
                    }}
                  />
                </div>
              </div>
            )}

            {exportStatus === "complete" && exportDownloadUrl && (
              <div className="mb-4">
                <div className={`mb-3 ${successNoticeClass}`}>
                  {t("Export ready!")}
                </div>
                <a
                  href={exportDownloadUrl}
                  download
                  className={saveBtnClass}
                >
                  {t("Download oghmanotes-vault.zip")}
                </a>
                <p className="mt-2 text-xs text-text-tertiary">
                  {t("Link expires in 24 hours.")}
                </p>
              </div>
            )}

            {exportStatus === "failed" && (
              <div className={`mb-4 ${errorNoticeClass}`}>
                {exportError || t("Export failed. Please try again.")}
              </div>
            )}

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => void handleVaultExport()}
                disabled={exportStatus === "processing"}
                className={cn(
                  secondaryBtnClass,
                  exportStatus === "processing"
                    ? "opacity-50 cursor-not-allowed"
                    : "",
                )}
              >
                {exportStatus === "processing"
                  ? t("Exporting...")
                  : t("Export vault")}
              </button>
              {exportStatus === "processing" && (
                <button
                  type="button"
                  onClick={handleCancelExport}
                  disabled={exportCancelRequested}
                  className={cn(
                    secondaryBtnClass,
                    exportCancelRequested ? "opacity-50 cursor-not-allowed" : "",
                  )}
                >
                  {exportCancelRequested ? t("Cancelling...") : t("Cancel")}
                </button>
              )}
            </div>
          </div>

          <div className="py-5">
            <h3 className="text-sm/6 font-medium text-text">
              {t("Calendar Subscription")}
            </h3>
            <CalendarSubscription />
          </div>
      </SettingsCardBody>
    </SettingsCard>
  );
}
