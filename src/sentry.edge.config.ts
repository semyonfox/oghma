import * as Sentry from "@sentry/nextjs";
import { serverEnvironment, monitoringOptions, requestTracesSampler, traceSampleRate } from "./lib/monitoring/options";

const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
const environment = serverEnvironment();
if (dsn && environment) {
  Sentry.init({
    ...monitoringOptions("edge"),
    dsn,
    environment,
    release: process.env.NEXT_PUBLIC_SENTRY_RELEASE,
    tracesSampler: requestTracesSampler(
      traceSampleRate(process.env.NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE),
    ),
  });
}
