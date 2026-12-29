import { useEffect, useRef } from "react";
import { isRecord } from "@/lib/utils/is-record";

export interface PreviewFile {
  title: string;
  action: "add" | "skip";
  changed: boolean;
  folders: string[];
}

/** A file left out of an import for being over the size limit. */
export interface TooLargeFile {
  name: string;
  size: number;
}

export interface PollingJobData {
  job?: {
    status?: string;
    error?: string;
    jobId?: string;
  };
  progress?: {
    completed: number;
    total: number;
    percent?: number;
  };
  downloadUrl?: string;
  preview?: PreviewFile[];
  tooLarge?: TooLargeFile[];
  canUndo?: boolean;
}

const INVALID = Symbol("invalid");
type Field<T> = T | undefined | typeof INVALID;

// APIs often send null for an absent field. Treat it as absent rather than
// rejecting the whole poll, which used to drop every vault status response
function optionalString(value: unknown): Field<string> {
  if (value === undefined || value === null) return undefined;
  return typeof value === "string" ? value : INVALID;
}

function optionalNumber(value: unknown): Field<number> {
  if (value === undefined || value === null) return undefined;
  return typeof value === "number" ? value : INVALID;
}

function isPreviewFile(value: unknown): value is PreviewFile {
  return isRecord(value) &&
    typeof value.title === "string" &&
    (value.action === "add" || value.action === "skip") &&
    typeof value.changed === "boolean" &&
    Array.isArray(value.folders) && value.folders.every((folder) => typeof folder === "string");
}

function isTooLargeFile(value: unknown): value is TooLargeFile {
  return isRecord(value) && typeof value.name === "string" && typeof value.size === "number";
}

/**
 * Validate a poll response and normalise null fields to undefined, so
 * `PollingJobData` describes what callers actually receive. Returns null for a
 * response that does not have the expected shape.
 */
export function parsePollingJobData(value: unknown): PollingJobData | null {
  if (!isRecord(value)) return null;
  const data: PollingJobData = {};

  if (value.job !== undefined && value.job !== null) {
    if (!isRecord(value.job)) return null;
    const status = optionalString(value.job.status);
    const error = optionalString(value.job.error);
    const jobId = optionalString(value.job.jobId);
    if (status === INVALID || error === INVALID || jobId === INVALID) return null;
    data.job = { status, error, jobId };
  }

  if (value.progress !== undefined && value.progress !== null) {
    const progress = value.progress;
    if (
      !isRecord(progress) ||
      typeof progress.completed !== "number" ||
      typeof progress.total !== "number"
    ) {
      return null;
    }
    const percent = optionalNumber(progress.percent);
    if (percent === INVALID) return null;
    data.progress = { completed: progress.completed, total: progress.total, percent };
  }

  const downloadUrl = optionalString(value.downloadUrl);
  if (downloadUrl === INVALID) return null;
  data.downloadUrl = downloadUrl;

  if (value.preview !== undefined && value.preview !== null) {
    if (!Array.isArray(value.preview) || !value.preview.every(isPreviewFile)) return null;
    data.preview = value.preview;
  }
  if (value.tooLarge !== undefined && value.tooLarge !== null) {
    if (!Array.isArray(value.tooLarge) || !value.tooLarge.every(isTooLargeFile)) return null;
    data.tooLarge = value.tooLarge;
  }
  if (typeof value.canUndo === "boolean") data.canUndo = value.canUndo;
  return data;
}

export interface PollingJobOptions {
  url: string;
  /** Polling interval in ms (default 3000) */
  interval?: number;
  enabled: boolean;
  /**
   * Called on each successful poll response. Return true to stop polling
   * (terminal state reached). The raw JSON data is passed in.
   */
  onData: (data: PollingJobData) => boolean;
  /** Called when a poll request fails (optional) */
  onError?: (error: unknown) => void;
}

/**
 * Generic polling hook for long-running jobs.
 * Polls the given URL at the given interval while `enabled` is true.
 * The `onData` callback should return `true` when the job has reached
 * a terminal state and polling should stop.
 */
export function usePollingJob({
  url,
  interval = 3000,
  enabled,
  onData,
  onError,
}: PollingJobOptions): void {
  // keep callbacks in refs so the interval closure always sees the latest
  const onDataRef = useRef(onData);
  const onErrorRef = useRef(onError);

  useEffect(() => {
    onDataRef.current = onData;
    onErrorRef.current = onError;
  }, [onData, onError]);

  // Track self-stops so the poll does not continue.
  const stoppedRef = useRef(false);

  // reset stopped flag when enabled transitions back to true
  useEffect(() => {
    if (enabled) {
      stoppedRef.current = false;
    }
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;

    let active = true;
    let activeController: AbortController | undefined;
    let timer: ReturnType<typeof setInterval> | undefined;

    const poll = async () => {
      // An interval tick is not a request queue. If a poll is slow, skip the
      // tick and wait for the next interval after it settles.
      if (stoppedRef.current || activeController) return;

      const controller = new AbortController();
      activeController = controller;

      const run = async () => {
        const res = await fetch(url, { signal: controller.signal });
        if (!active || controller.signal.aborted) return;
        if (!res.ok) return;
        const data = parsePollingJobData(await res.json());
        if (!active || controller.signal.aborted) return;
        if (!data) {
          onErrorRef.current?.(new Error("Invalid polling job response"));
          return;
        }
        const done = onDataRef.current(data);
        if (done) {
          stoppedRef.current = true;
          if (timer) clearInterval(timer);
        }
      };
      await run()
        .catch((err: unknown) => {
          if (active && !controller.signal.aborted) {
            onErrorRef.current?.(err);
          }
        })
        .finally(() => {
          if (activeController === controller) {
            activeController = undefined;
          }
        });
    };

    timer = setInterval(() => {
      void poll();
    }, interval);

    return () => {
      active = false;
      clearInterval(timer);
      activeController?.abort();
    };
  }, [url, interval, enabled]);
}
