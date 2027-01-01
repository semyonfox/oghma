import * as Sentry from "@sentry/nextjs";
import {
  browserEnvironment,
  monitoringOptions,
  traceSampleRate,
} from "./lib/monitoring/options";

const environment = browserEnvironment(window.location.hostname);
if (environment && process.env.NEXT_PUBLIC_SENTRY_DSN) {
  Sentry.init({
    ...monitoringOptions("web"),
    dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
    environment,
    release: process.env.NEXT_PUBLIC_SENTRY_RELEASE,
    tracesSampleRate: traceSampleRate(
      process.env.NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE,
    ),
  });
}

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
