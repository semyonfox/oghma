import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { describe, expect, it, vi } from "vitest";

import { MarkerDispatchRejectedError, MarkerWorkerNotReadyError } from "@/lib/marker/errors";
import {
  requestVastEndpoint,
  vastWorkloadCost,
} from "@/lib/marker/vast";

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const config = {
  endpointName: "oghma-marker",
  endpointApiKey: "endpoint-secret",
  totalTimeoutMs: 10_000,
  workerTimeoutMs: 5_000,
  maxPollIntervalMs: 100,
};

describe("Vast Serverless REST client", () => {
  it("routes and sends the worker envelope used by the current Vast SDK", async () => {
    let clock = 1_000;
    const fetchMock = vi.fn(async (url: string | URL, _init?: RequestInit) => {
      if (String(url).startsWith("https://run.vast.ai/route/")) {
        return jsonResponse({
          request_idx: 42,
          url: "https://worker.vast.example",
          signature: "signed-route",
        });
      }
      clock += 250;
      return jsonResponse({ success: true, resultKey: "result.json" });
    });

    const result = await requestVastEndpoint(
      "/marker/job",
      { requestId: "job-1" },
      100,
      config,
      {
        fetch: fetchMock as typeof fetch,
        now: () => clock,
        random: () => 0,
        sleep: async () => undefined,
      },
    );

    expect(result.response).toEqual({
      success: true,
      resultKey: "result.json",
    });
    expect(result.metrics).toMatchObject({
      requestIndex: 42,
      routeCalls: 1,
      routePolls: 0,
      workerAttempts: 1,
      workerLatencyMs: 250,
      totalLatencyMs: 250,
    });

    const routeBody = JSON.parse(
      String((fetchMock.mock.calls[0]?.[1] as RequestInit).body),
    );
    expect(routeBody).toEqual({
      endpoint: "oghma-marker",
      api_key: "endpoint-secret",
      cost: 100,
      request_idx: 0,
      replay_timeout: 60,
    });

    const workerCall = fetchMock.mock.calls[1]!;
    expect(String(workerCall[0])).toContain(
      "https://worker.vast.example/marker/job",
    );
    const workerBody = JSON.parse(
      String((workerCall[1] as RequestInit).body),
    );
    expect(workerBody).toEqual({
      auth_data: {
        request_idx: 42,
        url: "https://worker.vast.example",
        signature: "signed-route",
      },
      session_id: null,
      payload: { requestId: "job-1" },
    });
  });

  it("keeps the router request index while polling a cold endpoint", async () => {
    let clock = 0;
    const routeBodies: Record<string, unknown>[] = [];
    const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
      if (String(url).startsWith("https://run.vast.ai/route/")) {
        routeBodies.push(JSON.parse(String(init?.body)));
        if (routeBodies.length === 1) {
          return jsonResponse({ request_idx: 17, status: "waiting" });
        }
        return jsonResponse({
          request_idx: 17,
          url: "https://worker.vast.example",
        });
      }
      return jsonResponse({ success: true });
    });

    const result = await requestVastEndpoint(
      "/marker/job",
      {},
      50,
      config,
      {
        fetch: fetchMock as typeof fetch,
        now: () => clock,
        random: () => 0,
        sleep: async (ms) => {
          clock += ms;
        },
      },
    );

    expect(routeBodies.map((body) => body.request_idx)).toEqual([0, 17]);
    expect(result.metrics).toMatchObject({
      requestIndex: 17,
      routeCalls: 2,
      routePolls: 1,
    });
  });

  it("re-routes retryable worker failures within a bounded attempt count", async () => {
    let workerCalls = 0;
    const fetchMock = vi.fn(async (url: string | URL) => {
      if (String(url).startsWith("https://run.vast.ai/route/")) {
        return jsonResponse({
          request_idx: 7,
          url: "https://worker.vast.example",
        });
      }
      workerCalls += 1;
      return workerCalls === 1
        ? jsonResponse({ error: "busy" }, 503)
        : jsonResponse({ success: true });
    });

    const result = await requestVastEndpoint(
      "/marker/job",
      {},
      100,
      { ...config, maxWorkerAttempts: 2 },
      {
        fetch: fetchMock as typeof fetch,
        now: () => 0,
        random: () => 0,
        sleep: async () => undefined,
      },
    );

    expect(workerCalls).toBe(2);
    expect(result.metrics.workerAttempts).toBe(2);
    expect(result.metrics.routeCalls).toBe(2);
  });

  it("stops polling when the total request deadline expires", async () => {
    let clock = 0;
    const fetchMock = vi.fn(async () =>
      jsonResponse({ request_idx: 9, status: "waiting" }),
    );

    await expect(
      requestVastEndpoint(
        "/marker/job",
        {},
        100,
        { ...config, totalTimeoutMs: 250 },
        {
          fetch: fetchMock as typeof fetch,
          now: () => clock,
          random: () => 0,
          sleep: async (ms) => {
            clock += ms;
          },
        },
      ),
    ).rejects.toThrow(
      new MarkerWorkerNotReadyError("Vast request timed out after 250ms, last router state: waiting"),
    );
  });

  it("fails at once when the router refuses the key with a 200", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        error_msg: "endpoint 39931 not found or unauthorized",
        url: "",
      }),
    );

    const error = await requestVastEndpoint(
      "/marker/job",
      {},
      100,
      config,
      {
        fetch: fetchMock as typeof fetch,
        now: () => 0,
        random: () => 0,
        sleep: async () => undefined,
      },
    ).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(MarkerDispatchRejectedError);
    expect(String(error)).toContain("endpoint 39931 not found or unauthorized");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not expose the endpoint API key in provider error text", async () => {
    const fetchMock = vi.fn(async () =>
      new Response("endpoint-secret rejected", { status: 401 }),
    );

    await expect(
      requestVastEndpoint(
        "/marker/job",
        {},
        100,
        config,
        {
          fetch: fetchMock as typeof fetch,
          now: () => 0,
          random: () => 0,
          sleep: async () => undefined,
        },
      ),
    ).rejects.toThrow("[redacted] rejected");
  });
});

describe("Vast client default transport", () => {
  // every other test injects fetch, which hid that node's global fetch rejects
  // the worker agent from the undici package. this one goes over a real socket
  it("reaches the worker with its long-running agent", async () => {
    const server = createServer((request, response) => {
      response.setHeader("content-type", "application/json");
      if (request.url?.startsWith("/route")) {
        const { port } = server.address() as AddressInfo;
        response.end(JSON.stringify({ request_idx: 7, url: `http://127.0.0.1:${port}/worker` }));
        return;
      }
      response.end(JSON.stringify({ success: true, path: request.url?.split("?")[0] }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    try {
      const result = await requestVastEndpoint(
        "/marker/job",
        { requestId: "job-1" },
        100,
        {
          ...config,
          routerUrl: `http://127.0.0.1:${port}/route/`,
          allowInsecureWorkerUrl: true,
          maxWorkerAttempts: 1,
        },
      );
      expect(result.response).toEqual({ success: true, path: "/worker/marker/job" });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe("Vast workload units", () => {
  it("uses a bounded size estimate and a stable unknown-size default", () => {
    expect(vastWorkloadCost(null)).toBe(100);
    expect(vastWorkloadCost(100)).toBe(25);
    expect(vastWorkloadCost(5 * 1024 * 1024)).toBe(500);
    expect(vastWorkloadCost(100 * 1024 * 1024)).toBe(2_000);
  });
});

describe("Vast failure classification", () => {
  const route = () =>
    jsonResponse({ request_idx: 7, url: "https://worker.vast.example" });

  function request(worker: () => Promise<Response>, routeResponse = route) {
    const fetchMock = vi.fn(async (url: string | URL) =>
      String(url).startsWith("https://run.vast.ai/route/")
        ? routeResponse()
        : worker(),
    );
    return requestVastEndpoint(
      "/marker/job",
      { requestId: "job-1" },
      100,
      { ...config, maxWorkerAttempts: 1 },
      {
        fetch: fetchMock as typeof fetch,
        random: () => 0,
        sleep: async () => undefined,
      },
    );
  }

  it("treats a refused route as definitive because no worker saw the payload", async () => {
    await expect(
      request(
        async () => jsonResponse({ success: true }),
        () => new Response("bad endpoint key", { status: 401 }),
      ),
    ).rejects.toBeInstanceOf(MarkerDispatchRejectedError);
  });

  it("treats a failure the worker reported itself as definitive", async () => {
    await expect(
      request(async () =>
        jsonResponse({ success: false, error: "source download failed" }, 502),
      ),
    ).rejects.toBeInstanceOf(MarkerDispatchRejectedError);
  });

  it.each([
    ["a lost worker response", async () => { throw new TypeError("socket hang up"); }],
    ["a proxy error page", async () => new Response("<html>bad gateway</html>", { status: 502 })],
  ])("keeps %s ambiguous so the result object is still observed", async (_name, worker) => {
    const error = await request(worker).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(MarkerDispatchRejectedError);
  });
});
