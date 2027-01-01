"use client";

import { settingRow } from "@/lib/settings/sections";
import { userMessage } from "@/lib/user-message";
import { type ChangeEvent, useEffect, useReducer, useState } from "react";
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
import {
  pollingJobSchema,
  type PollingJobData,
  type PreviewFile,
  type TooLargeFile,
  usePollingJob,
} from "@/lib/hooks/use-polling-job";

type JobStatus = "uploading" | "checking" | "ready" | "processing" | "complete" | "failed" | "cancelled";
type Progress = NonNullable<PollingJobData["progress"]>;
type VaultJob = {
  status: JobStatus | null;
  jobId: string | null;
  progress: Progress | null;
  error: string | null;
  cancelRequested: boolean;
};

const idleJob: VaultJob = { status: null, jobId: null, progress: null, error: null, cancelRequested: false };
const mergeJob = (job: VaultJob, changes: Partial<VaultJob>): VaultJob => ({ ...job, ...changes });
const isRunning = (status?: string) => status === "queued" || status === "processing";

async function requestVault(url: string, init: RequestInit, failure: string): Promise<Response> {
  const response = await fetch(url, init);
  if (!response.ok) throw new Error(await readResponseError(response, failure));
  return response;
}

const postJson = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

function uploadZip(url: string, file: File, size: number, onPercent: (percent: number) => void, failure: string) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url, true);
    xhr.setRequestHeader("Content-Type", "application/zip");
    xhr.setRequestHeader("x-amz-meta-expected-size", String(size));
    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable) onPercent(Math.round((evt.loaded / evt.total) * 100));
    };
    xhr.onload = () => (xhr.status < 400 ? resolve() : reject(new Error(failure)));
    xhr.onerror = () => reject(new Error(failure));
    xhr.send(file);
  });
}

function JobProgress({ text, label, progress }: { text: string; label: string; progress: Progress | null }) {
  const counted = progress !== null && progress.total > 0;
  return (
    <div className="mb-4">
      <div className="flex items-center justify-between text-sm text-text-secondary mb-1">
        <span>{text}</span>
        {progress?.percent != null && <span>{progress.percent}%</span>}
      </div>
      <div
        className="w-full bg-subtle rounded-full h-2"
        role="progressbar"
        aria-valuemin={0}
        aria-label={label}
        aria-valuemax={counted ? progress.total : 100}
        aria-valuenow={counted ? progress.completed : (progress?.percent ?? 0)}
      >
        <div
          className="bg-accent h-2 rounded-full w-full origin-left transition-[scale] duration-150 ease-out rtl:origin-right"
          style={{ scale: `${(progress?.percent ?? 0) / 100} 1` }}
        />
      </div>
    </div>
  );
}

function CancelJobButton({ requested, onClick }: { requested: boolean; onClick: () => void }) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={requested}
      className={cn(secondaryBtnClass, requested ? "opacity-50 cursor-not-allowed" : "")}
    >
      {requested ? t("Cancelling...") : t("Cancel")}
    </button>
  );
}

export default function DataExportSection() {
  const { t } = useI18n();

  const [importJob, patchImport] = useReducer(mergeJob, idleJob);
  const [exportJob, patchExport] = useReducer(mergeJob, idleJob);
  const [importPreview, setImportPreview] = useState<PreviewFile[]>([]);
  const [importTooLarge, setImportTooLarge] = useState<TooLargeFile[]>([]);
  const [importCanUndo, setImportCanUndo] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const [exportDownloadUrl, setExportDownloadUrl] = useState<string | null>(null);
  const [jobsUnavailable, setJobsUnavailable] = useState(false);
  const [jobsAttempt, setJobsAttempt] = useState(0);

  // a job that is already running answers 409, and confirming replaces it
  async function startJob(
    patch: (changes: Partial<VaultJob>) => void,
    post: (force: boolean) => Promise<Response>,
    { question, failure }: { question: string; failure: string },
  ): Promise<string | null> {
    let response = await post(false);
    while (response.status === 409) {
      patch({ status: null });
      if (!confirm(question)) return null;
      response = await post(true);
    }
    if (!response.ok) throw new Error(await readResponseError(response, failure));
    const { jobId } = await response.json();
    return jobId;
  }

  function failJob(patch: (changes: Partial<VaultJob>) => void, error: unknown, fallback: string) {
    const message = userMessage(error, fallback);
    patch({ status: "failed", error: message });
    toast.error(message);
  }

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
      patchImport({ status: "uploading", progress: null, error: null });
      setImportTooLarge([]);
      setImportCanUndo(false);

      const presigned = await requestVault(
        "/api/vault/import",
        postJson({ filename: file.name, contentLength: file.size }),
        t("Failed to get upload URL"),
      );
      const { uploadUrl, s3Key, contentLength } = await presigned.json();
      await uploadZip(
        uploadUrl,
        file,
        contentLength,
        (percent) => patchImport({ progress: { completed: percent, total: 100, percent } }),
        t("Upload failed"),
      );

      patchImport({ status: "checking", progress: null });
      const jobId = await startJob(
        patchImport,
        (force) => fetch("/api/vault/import/start", postJson(force ? { s3Key, force } : { s3Key })),
        {
          question: t("An import is already in progress. Cancel it and start a new one?"),
          failure: t("Failed to start import"),
        },
      );
      // a confirmed replacement went through the 409 branch, which cleared the status
      if (jobId) patchImport({ status: "checking", jobId });
    };
    await run()
      .catch((err: unknown) => {
        console.error("Vault import failed:", err);
        failJob(patchImport, err, t("Import failed"));
      })
      .finally(() => {
        input.value = "";
      });
  }

  async function handleVaultExport() {
    const run = async () => {
      const jobId = await startJob(
        patchExport,
        (force) => {
          patchExport({ status: "processing", error: null });
          setExportDownloadUrl(null);
          return fetch(force ? "/api/vault/export?force=true" : "/api/vault/export", { method: "POST" });
        },
        {
          question: t("An export is already in progress. Cancel it and start a new one?"),
          failure: t("Failed to start export"),
        },
      );
      if (!jobId) return;
      patchExport({ jobId });
      toast.success(t("Export started! We'll notify you when it's ready."));
    };
    await run().catch((err: unknown) => {
      console.error("Vault export failed:", err);
      failJob(patchExport, err, t("Export failed"));
    });
  }

  async function runImportAction(action: string, failure: string, done: (response: Response) => Promise<void> | void) {
    setImportBusy(true);
    await requestVault(`/api/vault/jobs/${importJob.jobId}/${action}`, { method: "POST" }, failure)
      .then(done)
      .catch((err: unknown) => toast.error(err instanceof Error ? err.message : failure))
      .finally(() => setImportBusy(false));
  }

  async function handleConfirmImport() {
    if (!importJob.jobId) return;
    await runImportAction("confirm", t("Failed to start import"), () => {
      patchImport({ status: "processing", progress: null, error: null });
      toast.success(t("Import started! Processing your vault..."));
    });
  }

  async function handleUndoImport() {
    if (!importJob.jobId) return;
    if (!confirm(t("Move everything this import added to Trash? Files you have edited stay."))) return;
    await runImportAction("undo", t("Couldn't undo the import"), async (response) => {
      const { removed, kept } = await response.json();
      setImportCanUndo(false);
      patchImport({ status: null, error: null });
      toast.success(t("Import undone. Moved to Trash: {removed}. Kept: {kept}.", { removed, kept }));
    });
  }

  function cancelJob(jobId: string, failure: string) {
    return requestVault(`/api/vault/jobs/${jobId}/cancel`, { method: "DELETE" }, failure);
  }

  async function handleDismissPreview() {
    if (!importJob.jobId) return;
    const failure = t("Failed to cancel import");
    setImportBusy(true);
    await cancelJob(importJob.jobId, failure)
      .then(() => {
        patchImport({ status: null, error: null });
        // brings back the undo button of the import before this one
        setJobsAttempt((value) => value + 1);
      })
      .catch(() => toast.error(failure))
      .finally(() => setImportBusy(false));
  }

  async function handleStop(
    { jobId }: VaultJob,
    patch: (changes: Partial<VaultJob>) => void,
    { question, requested, failure }: { question: string; requested: string; failure: string },
  ) {
    if (!jobId || !confirm(question)) return;
    patch({ cancelRequested: true });
    await cancelJob(jobId, failure)
      .then(() => toast.info(requested))
      .catch(() => {
        patch({ cancelRequested: false });
        toast.error(failure);
      });
  }

  function followJob(
    { job, progress }: PollingJobData,
    patch: (changes: Partial<VaultJob>) => void,
    words: { complete: string; cancelled: string; failed: string },
  ): boolean {
    // the job row is gone (Clear Vault deletes it), so there is nothing left to watch
    if (!job) {
      patch({ status: null, cancelRequested: false });
      return true;
    }
    if (job.status === "failed") {
      const error = job.error || words.failed;
      patch({ status: "failed", error, cancelRequested: false });
      toast.error(error);
      return true;
    }
    if (progress) patch({ progress });
    if (job.status === "complete") {
      patch({ status: "complete", error: job.error || null, cancelRequested: false });
      toast.success(words.complete);
      return true;
    }
    if (job.status === "cancelled") {
      patch({ status: "cancelled", cancelRequested: false });
      toast.info(words.cancelled);
      return true;
    }
    return false;
  }

  const importStatus = importJob.status;
  const exportStatus = exportJob.status;
  const importStoppable = importStatus === "checking" || importStatus === "processing";
  const importWorking = importStatus === "uploading" || importStoppable;

  function showPreview({ job, preview }: PollingJobData) {
    patchImport({ status: "ready", error: job?.error || null });
    setImportPreview(preview ?? []);
  }

  usePollingJob({
    url: "/api/vault/status?type=vault-import",
    interval: 3000,
    enabled: !!importJob.jobId && importStoppable,
    onData: (data) => {
      if (data.job) {
        setImportCanUndo(Boolean(data.canUndo));
        setImportTooLarge(data.tooLarge ?? []);
      }
      if (data.job?.status === "ready") {
        showPreview(data);
        return true;
      }
      return followJob(data, patchImport, {
        complete: t("Vault import complete!"),
        cancelled: t("Import cancelled."),
        failed: t("Import failed"),
      });
    },
  });

  usePollingJob({
    url: "/api/vault/status?type=vault-export",
    interval: 3000,
    enabled:
      !!exportJob.jobId &&
      exportStatus !== "complete" &&
      exportStatus !== "failed" &&
      exportStatus !== "cancelled",
    onData: (data) => {
      if (!data.job) patchExport({ jobId: null });
      if (data.job?.status === "complete") {
        setExportDownloadUrl(data.downloadUrl ?? null);
        // no link means the archive already expired, so there is nothing to offer
        if (!data.downloadUrl) {
          patchExport({ status: null, jobId: null, cancelRequested: false, ...(data.progress && { progress: data.progress }) });
          return true;
        }
      }
      return followJob(data, patchExport, {
        complete: t("Vault export ready!"),
        cancelled: t("Export cancelled."),
        failed: t("Export failed"),
      });
    },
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
          const data = pollingJobSchema.parse(await importRes.json());
          const { job, progress = null, tooLarge = [], canUndo } = data;
          if (job) patchImport({ jobId: job.jobId ?? null });
          setImportCanUndo(Boolean(canUndo));
          setImportTooLarge(tooLarge);
          if (job?.status === "ready") {
            showPreview(data);
          } else if (isRunning(job?.status)) {
            patchImport({ status: "processing", progress, cancelRequested: Boolean(job?.cancelRequested) });
            // an old successful import isn't news, so only a failure or files left out are restored
          } else if (job?.status === "failed" || (job?.status === "complete" && (job.error || tooLarge.length))) {
            patchImport({ status: job.status, error: job.error || null, progress });
          }
        }
        if (exportRes.ok) {
          const { job, downloadUrl, progress = null } = pollingJobSchema.parse(await exportRes.json());
          if (job && isRunning(job.status)) {
            patchExport({ status: "processing", jobId: job.jobId ?? null, progress, cancelRequested: Boolean(job.cancelRequested) });
          } else if (job?.status === "complete" && downloadUrl) {
            patchExport({ status: "complete", progress });
            setExportDownloadUrl(downloadUrl);
          } else if (job?.status === "failed") {
            patchExport({ status: "failed", error: job.error || null });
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
              <JobProgress
                text={t("Uploading...")}
                label={t("Uploading...")}
                progress={importJob.progress ?? { completed: 0, total: 100, percent: 0 }}
              />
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
              <JobProgress
                text={
                  importJob.progress
                    ? `${t("Processing")} ${importJob.progress.completed}${importJob.progress.total > 0 ? `/${importJob.progress.total}` : ""} ${t("files")}...`
                    : t("Processing...")
                }
                label={t("Processing...")}
                progress={importJob.progress}
              />
            )}

            {importStatus === "complete" && (
              <div role="status" className={`mb-4 ${successNoticeClass}`}>
                {t("Import complete!")}
                {importJob.progress &&
                  ` ${t("Files processed: {count}", { count: importJob.progress.completed })}`}
              </div>
            )}

            {(importStatus === "complete" || importStatus === "ready") && importJob.error && (
              <div role="alert" className={`mb-4 break-words ${warningNoticeClass}`}>
                {importJob.error}
              </div>
            )}

            {importStatus === "failed" && (
              <div role="alert" className={`mb-4 ${errorNoticeClass}`}>
                {importJob.error || t("Import failed. Please try again.")}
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
                disabled={importWorking}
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
              {importStoppable && (
                <CancelJobButton
                  requested={importJob.cancelRequested}
                  onClick={() =>
                    void handleStop(importJob, patchImport, {
                      question: t("Stop this import? Files processed so far will remain."),
                      requested: t("Import cancellation requested. Stopping after current file..."),
                      failure: t("Failed to cancel import"),
                    })
                  }
                />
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
              <JobProgress
                text={
                  exportJob.progress
                    ? `${t("Exporting")} ${exportJob.progress.completed}/${exportJob.progress.total} ${t("files")}...`
                    : t("Generating export... This may take a few minutes.")
                }
                label={t("Exporting")}
                progress={exportJob.progress}
              />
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
                {exportJob.error || t("Export failed. Please try again.")}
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
                <CancelJobButton
                  requested={exportJob.cancelRequested}
                  onClick={() =>
                    void handleStop(exportJob, patchExport, {
                      question: t("Stop this export?"),
                      requested: t("Export cancellation requested. Stopping after current file..."),
                      failure: t("Failed to cancel export"),
                    })
                  }
                />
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
