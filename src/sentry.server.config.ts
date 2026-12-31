import * as Sentry from "@sentry/nextjs";
import { serverEnvironment, monitoringOptions, requestTracesSampler, traceSampleRate } from "./lib/monitoring/options";

const dsn = process.env.SENTRY_DSN || process.env.NEXT_PUBLIC_SENTRY_DSN;
const environment = serverEnvironment();
if (dsn && environment) {
  Sentry.init({
    ...monitoringOptions("server"),
    dsn,
    environment,
    release: process.env.SENTRY_RELEASE,
    tracesSampler: requestTracesSampler(traceSampleRate(process.env.SENTRY_TRACES_SAMPLE_RATE)),
  });
}
