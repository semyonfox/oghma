import logger from "@/lib/logger";
import { monitoringPath } from "@/lib/monitoring/privacy";
import { getTraceId, requestTraceId, withTrace } from "@/lib/trace";

/** trace, log line and `x-request-id` header for routes that shape their own errors or skip the origin check */
export function withRequestTrace<Req extends Request, ContextArgs extends unknown[], Res extends Response>(
  handler: (request: Req, ...context: ContextArgs) => Promise<Res>,
): (request: Req, ...context: ContextArgs) => Promise<Res> {
  return (request, ...context) =>
    withTrace(async () => {
      const started = performance.now();
      const response = await handler(request, ...context);
      response.headers.set("x-request-id", getTraceId());
      // a 5xx was already logged as an error and reported with its stack.
      // streamed responses (chat, events) count the time to their headers
      const line = {
        method: request.method,
        route: monitoringPath(request.url),
        status: response.status,
        durationMs: performance.now() - started,
      };
      if (response.status >= 500) logger.warn("request completed", line);
      else logger.info("request completed", line);
      return response;
    }, requestTraceId(request.headers.get("x-request-id")));
}
