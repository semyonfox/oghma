import { useEffect, useRef } from "react";
import { z } from "zod";

// the API sends null for an absent field, which counts as absent rather than rejecting the whole poll
const optional = <Schema extends z.ZodType>(schema: Schema) =>
  schema.nullish().transform((value) => value ?? undefined);

const previewFileSchema = z.object({
  title: z.string(),
  action: z.enum(["add", "skip"]),
  changed: z.boolean(),
  folders: z.array(z.string()),
});
const tooLargeFileSchema = z.object({ name: z.string(), size: z.number() });

export const pollingJobSchema = z.object({
  job: optional(
    z.object({
      status: optional(z.string()),
      error: optional(z.string()),
      jobId: optional(z.string()),
      cancelRequested: z.boolean().optional().catch(undefined),
    }),
  ),
  progress: optional(
    z.object({
      completed: z.number(),
      total: z.number(),
      percent: optional(z.number()),
    }),
  ),
  downloadUrl: optional(z.string()),
  preview: optional(z.array(previewFileSchema)),
  tooLarge: optional(z.array(tooLargeFileSchema)),
  canUndo: z.boolean().optional().catch(undefined),
});

export type PollingJobData = z.infer<typeof pollingJobSchema>;
export type PreviewFile = z.infer<typeof previewFileSchema>;
/** A file left out of an import for being over the size limit. */
export type TooLargeFile = z.infer<typeof tooLargeFileSchema>;

export interface PollingJobOptions {
  url: string;
  /** Polling interval in ms (default 3000) */
  interval?: number;
  enabled: boolean;
  /**
   * Called on each successful poll response. Return true to stop polling
   * (terminal state reached).
   */
  onData: (data: PollingJobData) => boolean;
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
}: PollingJobOptions): void {
  // kept in a ref so the interval closure always sees the latest
  const onDataRef = useRef(onData);

  useEffect(() => {
    onDataRef.current = onData;
  }, [onData]);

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
        const data = pollingJobSchema.parse(await res.json());
        if (!active || controller.signal.aborted) return;
        const done = onDataRef.current(data);
        if (done) {
          stoppedRef.current = true;
          if (timer) clearInterval(timer);
        }
      };
      await run()
        // a failed or malformed poll is skipped, the next tick asks again
        .catch(() => {})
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
