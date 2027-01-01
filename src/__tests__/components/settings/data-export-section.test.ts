// @vitest-environment jsdom

import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

vi.mock("@/lib/notes/hooks/use-i18n", () => ({
  __esModule: true,
  default: () => ({ t: (key: string) => key }),
}));

vi.mock("sonner", () => ({ toast: mocks.toast }));

import DataExportSection from "@/components/settings/data-export-section";

const originalFetch = globalThis.fetch;
const originalXhr = globalThis.XMLHttpRequest;
const fetchMock = vi.fn();

class FakeXMLHttpRequest {
  static instances: FakeXMLHttpRequest[] = [];

  method = "";
  url = "";
  status = 200;
  body: Document | XMLHttpRequestBodyInit | null = null;
  headers = new Map<string, string>();
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  upload: { onprogress: ((event: ProgressEvent) => void) | null } = {
    onprogress: null,
  };

  constructor() {
    FakeXMLHttpRequest.instances.push(this);
  }

  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }

  setRequestHeader(name: string, value: string) {
    this.headers.set(name, value);
  }

  send(body: Document | XMLHttpRequestBodyInit | null) {
    this.body = body;
    queueMicrotask(() => this.onload?.());
  }
}

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function requestUrl(input: RequestInfo | URL) {
  return typeof input === "string" ? input : input.toString();
}

function replyWithImportStatus({
  cancelRequested = false,
  completesOnPoll = false,
} = {}) {
  let polled = false;
  fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
    if (requestUrl(input) !== "/api/vault/status?type=vault-import") {
      return jsonResponse({});
    }
    const complete = polled && completesOnPoll;
    polled = true;
    return jsonResponse({
      job: {
        jobId: "job-1",
        type: "vault-import",
        status: complete ? "complete" : "processing",
        createdAt: "2026-10-06T00:00:00Z",
        startedAt: null,
        completedAt: null,
        expectedTotal: complete ? 3 : null,
        cancelRequested,
      },
      progress: { completed: 3, total: complete ? 3 : 0 },
    });
  });
}

function setSelectedFile(input: HTMLInputElement, file: File) {
  Object.defineProperty(input, "value", {
    configurable: true,
    writable: true,
    value: `C:\\fakepath\\${file.name}`,
  });
  fireEvent.change(input, { target: { files: [file] } });
}

describe("DataExportSection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    FakeXMLHttpRequest.instances.length = 0;
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    globalThis.XMLHttpRequest =
      FakeXMLHttpRequest as unknown as typeof XMLHttpRequest;

    fetchMock.mockImplementation(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = requestUrl(input);
        if (url === "/api/calendar/token") return jsonResponse({ token: null });
        if (url.startsWith("/api/vault/status")) {
          return jsonResponse({});
        }
        if (url === "/api/vault/import" && init?.method === "POST") {
          return jsonResponse({
            uploadUrl: "https://storage.example/upload",
            s3Key: "vault-uploads/u1/upload.ZIP",
            contentLength: 3,
          });
        }
        if (url === "/api/vault/import/start" && init?.method === "POST") {
          return jsonResponse({ jobId: "job-1" });
        }
        throw new Error(`Unexpected fetch: ${init?.method || "GET"} ${url}`);
      },
    );
  });

  afterAll(() => {
    globalThis.fetch = originalFetch;
    globalThis.XMLHttpRequest = originalXhr;
  });

  it("disables Google Calendar until a token is available", async () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    const { getByRole } = render(React.createElement(DataExportSection));
    const button = getByRole("button", { name: "Add to Google Calendar" });
    expect(button.hasAttribute("disabled")).toBe(true);
    await waitFor(() => {
      expect(document.body.textContent).toContain("Failed to load subscription URL");
    });
    fireEvent.click(button);
    expect(open).not.toHaveBeenCalled();
    open.mockRestore();
  });

  it("opens a subscription for the displayed feed and uses a regenerated token", async () => {
    let token = "test-calendar-token";
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (requestUrl(input) === "/api/calendar/token") {
        if (init?.method === "POST") token = "regenerated-test-token";
        return jsonResponse({ token });
      }
      return jsonResponse({});
    });
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const { getByRole } = render(React.createElement(DataExportSection));
    const button = getByRole("button", { name: "Add to Google Calendar" });
    await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false));
    for (const expectedToken of ["test-calendar-token", "regenerated-test-token"]) {
      await waitFor(() => {
        const input = getByRole("textbox", { name: "Calendar Subscription" }) as HTMLInputElement;
        expect(input.value).toBe(`${window.location.origin}/api/calendar/ical/${expectedToken}`);
      });
      fireEvent.click(button);
      expect(open).toHaveBeenLastCalledWith(
        `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(`webcal://${window.location.host}/api/calendar/ical/${expectedToken}`)}`,
        "_blank",
        "noopener,noreferrer",
      );
      if (expectedToken === "test-calendar-token") {
        fireEvent.click(getByRole("button", { name: "Regenerate URL" }));
      }
    }
    open.mockRestore();
    confirm.mockRestore();
  });

  it("accepts uppercase ZIP files and sends the signed upload constraints", async () => {
    render(React.createElement(DataExportSection));
    const input = document.querySelector(
      "#vault-import-file",
    ) as HTMLInputElement;
    const file = new File(["zip"], "Backup.ZIP", {
      type: "application/zip",
    });

    setSelectedFile(input, file);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/vault/import/start",
        expect.objectContaining({ method: "POST" }),
      );
    });

    const presignCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        requestUrl(url) === "/api/vault/import" && init?.method === "POST",
    );
    expect(JSON.parse(presignCall?.[1]?.body as string)).toEqual({
      filename: "Backup.ZIP",
      contentLength: 3,
    });

    expect(FakeXMLHttpRequest.instances).toHaveLength(1);
    const xhr = FakeXMLHttpRequest.instances[0];
    expect(xhr.method).toBe("PUT");
    expect(xhr.url).toBe("https://storage.example/upload");
    expect(xhr.headers.get("Content-Type")).toBe("application/zip");
    expect(xhr.headers.get("x-amz-meta-expected-size")).toBe("3");
    expect(xhr.body).toBe(file);
    expect(input.value).toBe("");
  });

  it("rejects non-ZIP files and resets the input for reselection", () => {
    render(React.createElement(DataExportSection));
    const input = document.querySelector(
      "#vault-import-file",
    ) as HTMLInputElement;
    const file = new File(["text"], "notes.txt", { type: "text/plain" });

    setSelectedFile(input, file);
    expect(mocks.toast.error).toHaveBeenCalledWith(
      "Please select a .zip file",
    );
    expect(input.value).toBe("");

    setSelectedFile(input, file);
    expect(mocks.toast.error).toHaveBeenCalledTimes(2);
    expect(input.value).toBe("");
    expect(
      fetchMock.mock.calls.some(
        ([url]) => requestUrl(url) === "/api/vault/import",
      ),
    ).toBe(false);
    expect(FakeXMLHttpRequest.instances).toHaveLength(0);
  });

  it.each([
    { response: () => new Response("upstream unavailable", { status: 502 }), message: "Failed to get upload URL" },
    { response: () => jsonResponse({ error: "Upload is too large" }, 413), message: "Upload is too large" },
  ])("shows the vault upload error $message", async ({ response, message }) => {
    fetchMock.mockImplementation(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = requestUrl(input);
        if (url === "/api/calendar/token") return jsonResponse({ token: null });
        if (url.startsWith("/api/vault/status")) {
          return jsonResponse({});
        }
        if (url === "/api/vault/import" && init?.method === "POST") {
          return response();
        }
        throw new Error(`Unexpected fetch: ${init?.method || "GET"} ${url}`);
      },
    );

    render(React.createElement(DataExportSection));
    const input = document.querySelector(
      "#vault-import-file",
    ) as HTMLInputElement;
    setSelectedFile(
      input,
      new File(["zip"], "Backup.zip", { type: "application/zip" }),
    );

    expect(await screen.findByText(message)).toBeTruthy();
    expect(input.value).toBe("");
  });

  it("follows a running import through to completion", async () => {
    vi.useFakeTimers();
    replyWithImportStatus({ completesOnPoll: true });

    try {
      await act(async () => {
        render(React.createElement(DataExportSection));
      });
      expect(screen.getByText("Processing 3 files...")).toBeTruthy();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(3000);
      });
      expect(screen.getByText(/Import complete!/)).toBeTruthy();
      expect(screen.queryByText("Processing 3 files...")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("follows a second export after the first ended without a download link", async () => {
    vi.useFakeTimers();
    let exports = 0;
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "POST") return jsonResponse({ jobId: `export-${++exports}` });
      if (!requestUrl(input).endsWith("vault-export") || exports === 0) return jsonResponse({});
      return jsonResponse({
        job: { jobId: `export-${exports}`, status: "complete" },
        downloadUrl: exports === 2 ? "https://storage.example/vault.zip" : undefined,
      });
    });

    try {
      await act(async () => {
        render(React.createElement(DataExportSection));
      });
      for (let run = 0; run < 2; run++) {
        expect(screen.queryByText("Export ready!")).toBeNull();
        await act(async () => {
          fireEvent.click(screen.getByRole("button", { name: "Export vault" }));
        });
        await act(async () => {
          await vi.advanceTimersByTimeAsync(3000);
        });
      }
      expect(screen.getByText("Export ready!")).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("imports only after the preview is confirmed", async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) =>
      requestUrl(input) === "/api/vault/status?type=vault-import"
        ? jsonResponse({
          job: { jobId: "job-1", status: "ready" },
          preview: [
            { title: "Folding.md", action: "add", changed: false, folders: ["Paper Boats", "Week 2"] },
            { title: "Old.md", action: "skip", changed: false, folders: [] },
          ],
        })
        : jsonResponse({}));
    render(React.createElement(DataExportSection));

    expect(await screen.findByText("Paper Boats / Week 2")).toBeTruthy();
    const confirmed = () => fetchMock.mock.calls.some(([url]) => requestUrl(url) === "/api/vault/jobs/job-1/confirm");
    expect(confirmed()).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Import" }));
    await waitFor(() => expect(confirmed()).toBe(true));
  });

  it("names the files that are too large before the import and in its report", async () => {
    let status = "ready";
    let importable = [{ title: "Folding.md", action: "add", changed: false, folders: [] }];
    fetchMock.mockImplementation(async (input: RequestInfo | URL) =>
      requestUrl(input) === "/api/vault/status?type=vault-import"
        ? jsonResponse({
          job: { jobId: "job-1", status },
          ...(status === "ready" ? { preview: importable } : { progress: { completed: 1, total: 1 } }),
          tooLarge: [{ name: "Week 2/film.mp4", size: 300 * 1024 ** 2 }],
        })
        : jsonResponse({}));

    const preview = render(React.createElement(DataExportSection));
    expect(await screen.findByText("Week 2/film.mp4")).toBeTruthy();
    expect(screen.getByText("300 MB")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Import the rest ({count})" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
    preview.unmount();

    importable = [];
    const nothingLeft = render(React.createElement(DataExportSection));
    expect(await screen.findByText("Nothing new to add.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Import/ })).toBeNull();
    nothingLeft.unmount();

    status = "complete";
    render(React.createElement(DataExportSection));
    expect(await screen.findByText(/Import complete!/)).toBeTruthy();
    expect(screen.getByText("Week 2/film.mp4")).toBeTruthy();
  });

  it("restores an outstanding cancel request after returning to settings", async () => {
    replyWithImportStatus({ cancelRequested: true });

    render(React.createElement(DataExportSection));

    const button = await screen.findByRole("button", { name: "Cancelling..." });
    expect(button.hasAttribute("disabled")).toBe(true);
  });

  it("keeps a persisted vault failure visible after returning to settings", async () => {
    fetchMock.mockImplementation(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = requestUrl(input);
        if (url === "/api/calendar/token") return jsonResponse({ token: null });
        if (url === "/api/vault/status?type=vault-import") {
          return jsonResponse({
            job: { status: "failed", error: "Storage object was unavailable" },
            progress: null,
          });
        }
        if (url === "/api/vault/status?type=vault-export") {
          return jsonResponse({});
        }
        throw new Error(`Unexpected fetch: ${init?.method || "GET"} ${url}`);
      },
    );

    render(React.createElement(DataExportSection));

    await waitFor(() => {
      expect(document.body.textContent).toContain("Storage object was unavailable");
    });
  });

  it("says when it could not check for a running import or export", async () => {
    let statusUp = false;
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = requestUrl(input);
      if (url === "/api/calendar/token") return jsonResponse({ token: null });
      if (url.startsWith("/api/vault/status")) {
        return statusUp ? jsonResponse({}) : new Response(null, { status: 503 });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    render(React.createElement(DataExportSection));

    expect((await screen.findByRole("alert")).textContent).toContain(
      "Couldn't check your export or import.",
    );
    statusUp = true;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });
});
