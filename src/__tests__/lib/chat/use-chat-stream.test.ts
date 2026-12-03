import { afterEach, describe, expect, it, vi } from "vitest";
import type { RefObject } from "react";
import {
  applyUpdate,
  consumeChatStream,
  consumeBackgroundGeneration,
  resolveResumeAssistantId,
} from "@/lib/chat/client-stream";
import {
  fetchChatSessionSnapshot,
  mapStoredChatMessages,
} from "@/lib/chat/hooks/use-chat-persistence";
import { isChatOperationCurrent } from "@/lib/chat/hooks/use-chat-stream";
import type { Message } from "@/lib/chat/types";

function ref(): RefObject<number | null> {
  return { current: null };
}

function baseMsg(content = "", parts: Message["parts"] = []): Message {
  return {
    id: "msg-1",
    role: "assistant",
    content,
    parts,
    timestamp: 0,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("chat operation ownership", () => {
  const baseOperation = {
    id: 4,
    routeSessionId: "session-1",
    createdSessionId: null,
  };

  it("rejects stale operations and route changes", () => {
    expect(isChatOperationCurrent(baseOperation, 5, "session-1")).toBe(false);
    expect(isChatOperationCurrent(baseOperation, 4, "session-2")).toBe(false);
  });

  it("accepts only the server-created route for a new-chat operation", () => {
    const operation = {
      id: 4,
      routeSessionId: null,
      createdSessionId: "session-created",
    };
    expect(isChatOperationCurrent(operation, 4, "session-created")).toBe(true);
    expect(isChatOperationCurrent(operation, 4, "session-other")).toBe(false);
  });
});

describe("applyUpdate — token + tool-call parts", () => {
  it("renders the initial RAG search with its query and matched note", () => {
    const msg = applyUpdate(
      baseMsg(),
      {
        type: "search",
        searchContext: {
          query: "invalid HTML syntax",
          scopeSize: null,
          resultsFound: 1,
          results: [
            { noteId: "note-1", title: "Complete Syntax", distance: 0.2 },
          ],
        },
      },
      ref(),
    );

    expect(msg.parts).toEqual([
      {
        type: "tool",
        name: "ragSearch",
        label: "Searched notes",
        detail: "“invalid HTML syntax” · Complete Syntax",
      },
    ]);
  });

  it("appends a token to the trailing text part", () => {
    const a = applyUpdate(baseMsg(), { type: "token", text: "hello" }, ref());
    expect(a.content).toBe("hello");
    expect(a.parts).toEqual([{ type: "text", text: "hello" }]);

    const b = applyUpdate(a, { type: "token", text: " world" }, ref());
    expect(b.content).toBe("hello world");
    expect(b.parts).toEqual([{ type: "text", text: "hello world" }]);
  });

  it("inserts a tool part between text segments and keeps content as plain prose", () => {
    let msg = applyUpdate(
      baseMsg(),
      { type: "token", text: "looking now." },
      ref(),
    );
    msg = applyUpdate(
      msg,
      { type: "tool-call", toolName: "getChunks", label: "Searching notes" },
      ref(),
    );
    msg = applyUpdate(msg, { type: "token", text: "found three" }, ref());

    expect(msg.content).toBe("looking now.found three");
    expect(msg.parts).toEqual([
      { type: "text", text: "looking now." },
      {
        type: "tool",
        name: "getChunks",
        label: "Searching notes",
        status: "running",
      },
      { type: "text", text: "found three" },
    ]);
  });

  it("supports back-to-back tool calls without dropping prior text", () => {
    let msg = applyUpdate(
      baseMsg(),
      { type: "token", text: "thinking…" },
      ref(),
    );
    msg = applyUpdate(
      msg,
      { type: "tool-call", toolName: "getChunks", label: "Searching notes" },
      ref(),
    );
    msg = applyUpdate(
      msg,
      { type: "tool-call", toolName: "readNote", label: "Reading note" },
      ref(),
    );

    expect(msg.parts).toEqual([
      { type: "text", text: "thinking…" },
      {
        type: "tool",
        name: "getChunks",
        label: "Searching notes",
        status: "running",
      },
      {
        type: "tool",
        name: "readNote",
        label: "Reading note",
        status: "running",
      },
    ]);
    expect(msg.content).toBe("thinking…");
  });

  it("opens a fresh text part when tokens arrive after a tool call", () => {
    let msg = applyUpdate(
      baseMsg(),
      { type: "tool-call", toolName: "getChunks", label: "Searching notes" },
      ref(),
    );
    msg = applyUpdate(msg, { type: "token", text: "ok" }, ref());

    expect(msg.parts).toEqual([
      {
        type: "tool",
        name: "getChunks",
        label: "Searching notes",
        status: "running",
      },
      { type: "text", text: "ok" },
    ]);
  });

  it("updates a completed read with the returned note title", () => {
    const started = applyUpdate(
      baseMsg(),
      {
        type: "tool-call",
        toolName: "readNote",
        label: "Reading note",
        toolCallId: "read-1",
        detail: "154b1133-54df-4e0e-a154-9b637750f106",
      },
      ref(),
    );
    const completed = applyUpdate(
      started,
      { type: "tool-result", toolCallId: "read-1", detail: "Complete Syntax", notes: [
        { id: "154b1133-54df-4e0e-a154-9b637750f106", title: "Complete Syntax" },
      ] },
      ref(),
    );

    expect(completed.parts).toEqual([
      expect.objectContaining({
        type: "tool",
        detail: "154b1133-54df-4e0e-a154-9b637750f106",
        resultDetail: "Complete Syntax",
        notes: [{ id: "154b1133-54df-4e0e-a154-9b637750f106", title: "Complete Syntax" }],
        status: "completed",
      }),
    ]);
  });

  it("records stream errors as partial message parts", () => {
    const msg = applyUpdate(
      baseMsg("partial", [{ type: "text", text: "partial" }]),
      { type: "error", message: "Tool-call limit reached" },
      ref(),
    );

    expect(msg.partial).toBe(true);
    expect(msg.error).toBe("Tool-call limit reached");
    expect(msg.parts).toEqual([
      { type: "text", text: "partial" },
      { type: "error", text: "Tool-call limit reached" },
    ]);
  });
});

describe("background chat restore", () => {
  it("resumes into an existing partial assistant message", () => {
    const partial = baseMsg("partial answer");
    expect(resolveResumeAssistantId([partial], "new-id")).toBe(partial.id);
  });

  it("creates a target after the latest restored user message", () => {
    const user: Message = {
      id: "user-1",
      role: "user",
      content: "question",
      timestamp: 0,
    };
    expect(resolveResumeAssistantId([user], "new-id")).toBe("new-id");
  });

  it("clears partial output when a durable worker attempt is retried", () => {
    const message = baseMsg("partial answer", [
      { type: "text", text: "partial answer" },
    ]);

    expect(applyUpdate(message, { type: "reset" }, ref())).toEqual(
      expect.objectContaining({
        content: "",
        parts: [],
        thinking: undefined,
        error: undefined,
      }),
    );
  });

  it("maps a persisted background answer back to the live message shape", () => {
    expect(
      mapStoredChatMessages([
        {
          id: "answer-1",
          role: "assistant",
          content: "Finished while away",
          parts: [
            { type: "tool", name: "readNote", label: "Reading note" },
            { type: "text", text: "Finished while away" },
          ],
          metadata: { thinking: "Checking the note", thinkingDuration: 4 },
          created_at: "2026-07-15T00:00:00.000Z",
        },
      ]),
    ).toEqual([
      expect.objectContaining({
        id: "answer-1",
        role: "assistant",
        content: "Finished while away",
        parts: [
          { type: "reasoning", text: "Checking the note" },
          { type: "tool", name: "readNote", label: "Reading note" },
          { type: "text", text: "Finished while away" },
        ],
        thinking: "Checking the note",
        thinkingDuration: 4,
      }),
    ]);
  });

  it.each([
    ["an empty array", []],
    ["only malformed entries", [{ type: "tool", name: "missing-label" }, null]],
  ])(
    "falls back to canonical content when parts contain %s",
    (_label, parts) => {
      expect(
        mapStoredChatMessages([
          {
            id: "answer-1",
            role: "assistant",
            content: "Durable answer",
            parts,
          },
        ]),
      ).toEqual([
        expect.objectContaining({
          content: "Durable answer",
          parts: [{ type: "text", text: "Durable answer" }],
        }),
      ]);
    },
  );

  it.each([
    ["blank text", [{ type: "text", text: "   " }]],
    [
      "tool activity only",
      [{ type: "tool", name: "readNote", label: "Reading note" }],
    ],
  ])("appends canonical content when parts contain %s", (_label, parts) => {
    const [message] = mapStoredChatMessages([
      {
        id: "answer-1",
        role: "assistant",
        content: "Durable answer",
        parts,
      },
    ]);

    expect(message.parts).toEqual([
      ...parts,
      { type: "text", text: "Durable answer" },
    ]);
  });

  it("filters malformed persisted messages at the network boundary", () => {
    expect(
      mapStoredChatMessages([
        { id: "bad", role: "system", content: "not supported" },
        { id: "answer-1", role: "assistant", content: "Durable answer" },
      ]),
    ).toEqual([
      expect.objectContaining({ id: "answer-1", content: "Durable answer" }),
    ]);
  });

  it("loads an empty durable session and its active generation", async () => {
    const signal = new AbortController().signal;
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          session: {
            generation_status: "generating",
            active_generation_id: "generation-1",
          },
          messages: [],
          nextCursor: null,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      fetchChatSessionSnapshot("session-1", signal),
    ).resolves.toEqual({
      messages: [],
      nextCursor: null,
      generating: true,
      activeGenerationId: "generation-1",
    });
    expect(fetchMock).toHaveBeenCalledWith("/api/chat/sessions/session-1", {
      signal,
      cache: "no-store",
    });
  });
});

describe("chat event stream consumption", () => {
  function streamOf(value: string): ReadableStream<Uint8Array> {
    return new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(value));
        controller.close();
      },
    });
  }

  it("applies events and records the session", async () => {
    let messages = [baseMsg()];
    const onSession = vi.fn();
    const setMessages = (update: React.SetStateAction<Message[]>) => {
      messages = typeof update === "function" ? update(messages) : update;
    };

    await consumeChatStream({
      body: streamOf(
        'event: meta\ndata: {"sessionId":"session-1"}\n\n' +
          'event: tool-call\ndata: {"toolName":"addTimeBlock"}\n\n' +
          'event: token\ndata: {"text":"Scheduled"}\n\n' +
          "event: done\ndata: {}\n\n",
      ),
      assistantId: "msg-1",
      userText: "Plan study",
      thinkingStartRef: ref(),
      setMessages,
      onSession,
      translate: (key) => key,
    });

    expect(onSession).toHaveBeenCalledWith("session-1", "Plan study");
    expect(messages[0]?.content).toBe("Scheduled");
  });

  it("rejects a disconnected stream that never sends done", async () => {
    await expect(
      consumeChatStream({
        body: streamOf('event: token\ndata: {"text":"partial"}\n\n'),
        assistantId: "msg-1",
        userText: "Question",
        thinkingStartRef: ref(),
        setMessages: () => undefined,
        onSession: () => undefined,
        translate: (key) => key,
      }),
    ).rejects.toThrow("before completion");
  });

  it("finishes at done even if the transport keeps the response open", async () => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          new TextEncoder().encode("event: done\ndata: {}\n\n"),
        );
      },
      cancel,
    });
    await expect(
      consumeChatStream({
        body,
        assistantId: "msg-1",
        userText: "Question",
        thinkingStartRef: ref(),
        setMessages: () => undefined,
        onSession: () => undefined,
        translate: (key) => key,
      }),
    ).resolves.toBeUndefined();
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("cancels the browser reader when its operation detaches", async () => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      pull() {
        // Keep the read pending until AbortSignal detaches the consumer.
      },
      cancel,
    });
    const controller = new AbortController();
    const consuming = consumeChatStream({
      body,
      assistantId: "msg-1",
      userText: "Question",
      thinkingStartRef: ref(),
      setMessages: () => undefined,
      onSession: () => undefined,
      translate: (key) => key,
      signal: controller.signal,
    });

    controller.abort();

    await expect(consuming).rejects.toMatchObject({ name: "AbortError" });
    expect(cancel).toHaveBeenCalledOnce();
  });
});

describe("chat failure recovery", () => {
  it("recovers old double-encoded metadata, sources, and activity without duplicating narration", () => {
    const [restored] = mapStoredChatMessages([
      {
        id: "saved",
        role: "assistant",
        content: "Let me check.",
        parts: JSON.stringify([
          { type: "text", text: "Let me check." },
          { type: "tool", name: "readNote", label: "Reading note" },
        ]),
        metadata: JSON.stringify({
          thinking: "Reasoning",
          partial: true,
          error: "Stopped",
        }),
        sources: JSON.stringify([{ id: "source", title: "Source" }]),
      },
    ]);
    expect(restored).toMatchObject({
      thinking: "Reasoning",
      partial: true,
      error: "Stopped",
      sources: [{ id: "source", title: "Source" }],
      parts: [
        { type: "reasoning", text: "Reasoning" },
        { type: "text", text: "Let me check." },
        { type: "tool", name: "readNote", label: "Reading note" },
      ],
    });
  });

  it("keeps reconnecting while each dropped connection delivered new events", async () => {
    let messages = [baseMsg()];
    const requested: string[] = [];
    // five drops in a row, each after one new event, then the final event
    const fetchMock = vi.fn(async (url: string) => {
      requested.push(new URL(url, "http://localhost").searchParams.get("after") ?? "");
      const index = requested.length;
      return new Response(
        index <= 5
          ? `id: ${index}-0\nevent: token\ndata: {"text":"${index}"}\n\n`
          : "id: 6-0\nevent: done\ndata: {}\n\n",
      );
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.useFakeTimers();
    try {
      const consuming = consumeBackgroundGeneration({
        generationId: "generation",
        assistantId: "msg-1",
        userText: "Question",
        signal: new AbortController().signal,
        activeGenerationRef: { current: null },
        consumeStream: (body, assistantId, userText, onEventId) =>
          consumeChatStream({
            body,
            assistantId,
            userText,
            onEventId,
            thinkingStartRef: ref(),
            setMessages: (update) => {
              messages = typeof update === "function" ? update(messages) : update;
            },
            onSession: () => {},
            translate: (key) => key,
          }),
      });
      await vi.runAllTimersAsync();
      await expect(consuming).resolves.toBeUndefined();
      expect(requested).toEqual(["0-0", "1-0", "2-0", "3-0", "4-0", "5-0"]);
      expect(messages[0].content).toBe("12345");
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it("gives up after repeated reconnects that deliver nothing", async () => {
    const fetchMock = vi.fn(async () => new Response(": heartbeat\n\n"));
    vi.stubGlobal("fetch", fetchMock);
    vi.useFakeTimers();
    try {
      const consuming = consumeBackgroundGeneration({
        generationId: "generation",
        assistantId: "msg-1",
        userText: "Question",
        signal: new AbortController().signal,
        activeGenerationRef: { current: null },
        consumeStream: (body, assistantId, userText, onEventId) =>
          consumeChatStream({
            body,
            assistantId,
            userText,
            onEventId,
            thinkingStartRef: ref(),
            setMessages: () => {},
            onSession: () => {},
            translate: (key) => key,
          }),
      });
      const settled = expect(consuming).rejects.toThrow("before completion");
      await vi.runAllTimersAsync();
      await settled;
      expect(fetchMock).toHaveBeenCalledTimes(4);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it("does not reconnect to a terminal provider failure or append duplicate error rows", async () => {
    let messages = [baseMsg()];
    const fetchMock = vi.fn(
      async () =>
        new Response(
          'id: 1-0\nevent: token\ndata: {"text":"Partial"}\n\nid: 2-0\nevent: error\ndata: {"message":"Interrupted"}\n\n',
        ),
    );
    vi.stubGlobal("fetch", fetchMock);
    try {
      await expect(
        consumeBackgroundGeneration({
          generationId: "generation",
          assistantId: "msg-1",
          userText: "Question",
          signal: new AbortController().signal,
          activeGenerationRef: { current: null },
          consumeStream: (body, assistantId, userText, onEventId) =>
            consumeChatStream({
              body,
              assistantId,
              userText,
              onEventId,
              thinkingStartRef: ref(),
              setMessages: (update) => {
                messages =
                  typeof update === "function" ? update(messages) : update;
              },
              onSession: () => {},
              translate: (key) => key,
            }),
        }),
      ).rejects.toThrow("Interrupted");
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(messages[0].content).toBe("Partial");
      expect(
        messages[0].parts?.filter((part) => part.type === "error"),
      ).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
