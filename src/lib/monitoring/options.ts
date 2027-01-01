import type { ClientOptions, TracesSamplerSamplingContext } from "@sentry/core";
import { privateDataCollection, routeSegments, sanitizeError, sanitizeSpan } from "./privacy";

// scanners probing /wp-admin and the like were most of the timings we paid for. sentry tests
// ignoreSpans when a span starts, before there is a 404 to match, so match a path that is not
// one of ours. ingress-nginx still logs every one
const known = [...routeSegments, "_next"].map((segment) => segment.replaceAll(".", "\\.")).join("|");
export const unknownPath = new RegExp(`^/(?:api/)?(?!(?:${known})(?:[/?#]|$))[^/?#]`);

export function monitoringOptions(
  service: "web" | "server" | "edge" | "worker",
) {
  return {
    dataCollection: privateDataCollection,
    maxBreadcrumbs: 0,
    beforeSend: sanitizeError,
    beforeSendSpan: sanitizeSpan,
    beforeSendLog: () => null,
    beforeSendMetric: () => null,
    tracePropagationTargets: [
      /^\/(?!\/)/,
      /^https:\/\/(dev\.)?oghmanotes\.ie(?:\/|$)/,
    ],
    strictTraceContinuation: true,
    initialScope: { tags: { service } },
    ignoreSpans: [{ attributes: { "http.target": unknownPath } }],
  } satisfies Partial<ClientOptions>;
}

// /api/events is a stream held open for up to 30 minutes, not a request worth timing
const PROBE_PATH = /^\/api\/(?:health|events)(?:[?#]|$)/;
const PROBE_AGENT = /^Netdata\b/;

// docker healthchecks and netdata poll both apps around the clock, so sampling
// them would spend more of the shared span quota than real traffic does. the
// request span is only named "GET" at this point, so match the path and agent
export function requestTracesSampler(rate: number) {
  return ({ attributes, normalizedRequest, inheritOrSampleWith }: TracesSamplerSamplingContext): number => {
    const target = attributes?.["http.target"] ?? attributes?.["url.path"];
    if (typeof target === "string" && PROBE_PATH.test(target)) return 0;
    const agent = normalizedRequest?.headers?.["user-agent"];
    if (typeof agent === "string" && PROBE_AGENT.test(agent)) return 0;
    return inheritOrSampleWith(rate);
  };
}

export function serverEnvironment() {
  const environment = process.env.DEPLOY_ENV;
  return environment === "dev" || environment === "prod" ? environment : undefined;
}

// prod reuses the image dev built, so the browser reads its environment from the
// host rather than the value baked in at build time
export function browserEnvironment(hostname: string): string | undefined {
  if (hostname === "dev.oghmanotes.ie") return "dev";
  if (hostname === "oghmanotes.ie" || hostname === "www.oghmanotes.ie")
    return "prod";
  return undefined;
}

export function traceSampleRate(value: string | undefined): number {
  if (value?.trim()) {
    const rate = Number(value);
    if (Number.isFinite(rate) && rate >= 0 && rate <= 1) return rate;
  }
  return process.env.NODE_ENV === "development" ? 1 : 0.1;
}
