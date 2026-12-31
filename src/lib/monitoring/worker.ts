import * as Sentry from "@sentry/node";
import { serverEnvironment, monitoringOptions } from "./options";

const dsn = process.env.SENTRY_DSN || process.env.NEXT_PUBLIC_SENTRY_DSN;
const environment = serverEnvironment();
if (dsn && environment) {
  Sentry.init({
    ...monitoringOptions("worker"),
    dsn,
    environment,
    release: process.env.SENTRY_RELEASE,
    // errors only. the worker's queue consumers and recovery polls run outside any request,
    // so with tracing on every postgres and redis call became a span with no parent that
    // sentry threw away, about 2M a day. tracing stays off until jobs get spans of their own
  });
}
