import { captureException, startSpan, withIsolationScope } from "@sentry/core";
import logger from "../logger";
import { getTraceContext, withJobTrace } from "../trace";

export type MonitoredOperation =
  | "study.classify"
  | "study.taxonomy"
  | "study.paper"
  | "worker.canvas"
  | "worker.chat"
  | "worker.note-reindex";

export function monitorOperation<T>(
  name: MonitoredOperation,
  work: () => Promise<T>,
): Promise<T> {
  return withJobTrace(() =>
    withIsolationScope((scope) => {
      scope.setTag("operation", name);
      const trace = getTraceContext();
      if (trace?.kind === "job") scope.setTag("jobId", trace.traceId);
      return startSpan({ name, op: "queue.process" }, async () => {
        const started = performance.now();
        try {
          const result = await work();
          logger.info("job completed", { operation: name, durationMs: performance.now() - started });
          return result;
        } catch (error) {
          captureException(error);
          logger.warn("job failed", { operation: name, durationMs: performance.now() - started, error });
          throw error;
        }
      });
    }),
  );
}
