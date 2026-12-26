import * as Sentry from "@sentry/nextjs";
import type { Instrumentation } from "next";

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("./sentry.server.config");
    const { validateEnv } = await import("@/lib/validate-env");
    validateEnv();
  }
  if (process.env.NEXT_RUNTIME === "edge") {
    await import("./sentry.edge.config");
  }
}

export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") {
    Sentry.captureRequestError(error, request, context);
    return;
  }
  const [{ default: logger }, { requestTraceId, withTrace }] = await Promise.all([
    import("@/lib/logger"),
    import("@/lib/trace"),
  ]);
  const forwarded = request.headers["x-request-id"];
  const requestId = requestTraceId(typeof forwarded === "string" ? forwarded : null);
  Sentry.withScope((scope) => {
    scope.setTag("requestId", requestId);
    Sentry.captureRequestError(error, request, context);
  });
  // Sentry keeps one event per error object, so this adds the log line only
  await withTrace(async () => logger.error("request crashed", { error }), requestId);
};
