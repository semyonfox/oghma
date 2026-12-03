#!/usr/bin/env node

import http, { type IncomingMessage, type ServerResponse } from "node:http";

const port = Number(process.env.PORT || 8081);

type JsonObject = Record<string, unknown>;

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage): Promise<JsonObject> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  if (chunks.length === 0) return {};
  const value: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (!isJsonObject(value)) {
    throw new Error("request body must be a JSON object");
  }
  return value;
}

function embeddingVector(): number[] {
  return Array.from({ length: 4096 }, (_, index) =>
    index === 0 ? 1 : Number((1 / (index + 1)).toFixed(8)),
  );
}

function streamChat(res: ServerResponse): void {
  res.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
    connection: "keep-alive",
  });
  res.write(
    `data: ${JSON.stringify({
      id: "e2e-chat",
      object: "chat.completion.chunk",
      choices: [{ delta: { content: "E2E fake answer." }, index: 0 }],
    })}\n\n`,
  );
  res.write("data: [DONE]\n\n");
  res.end();
}

function canvasRetrieval(messages: unknown[]) {
  const entries = messages.filter(isJsonObject);
  const prefix = "E2E Canvas retrieval: ";
  const prompt = entries.find((message) => message.role === "user" &&
    typeof message.content === "string" && message.content.startsWith(prefix));
  if (typeof prompt?.content !== "string") return;
  const query = prompt.content.slice(prefix.length);
  const output = entries.find((message) => message.role === "tool" && message.tool_call_id === "canvas-retrieval-1");
  if (!output) {
    return {
      finish_reason: "tool_calls",
      message: { role: "assistant", content: null, tool_calls: [{
        id: "canvas-retrieval-1",
        type: "function",
        function: { name: "getChunks", arguments: JSON.stringify({ query, mode: "semantic" }) },
      }] },
    };
  }

  const result: unknown = typeof output.content === "string" ? JSON.parse(output.content) : null;
  const hits = isJsonObject(result) && Array.isArray(result.results) ? result.results.filter(isJsonObject) : [];
  const hit = hits.find((item) => typeof item.text === "string" && item.text.includes(query));
  const content = typeof hit?.noteId === "string"
    ? `See [the imported PDF](/notes/${hit.noteId}).`
    : "The expected passage was not retrieved.";
  return { finish_reason: "stop", message: { role: "assistant", content } };
}

async function streamOrderedChat(
  res: ServerResponse,
  messages: unknown[],
): Promise<void> {
  const entries = messages.filter(isJsonObject);
  const usedTool = entries.some((message) => message.role === "tool");
  const interrupted = entries.some(
    (message) =>
      message.role === "user" &&
      typeof message.content === "string" &&
      message.content.includes("E2E ordered chat interrupt"),
  );
  res.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
  });
  const chunk = (delta: JsonObject, finishReason: string | null = null) =>
    res.write(
      `data: ${JSON.stringify({
        id: "e2e-ordered",
        object: "chat.completion.chunk",
        choices: [{ index: 0, delta, finish_reason: finishReason }],
      })}\n\n`,
    );
  if (!usedTool) {
    chunk({ reasoning: "First I will consult the app guide." });
    chunk({ content: "I am checking the guide.\n\n" });
    chunk({
      tool_calls: [
        {
          index: 0,
          id: "guide-1",
          type: "function",
          function: { name: "getAppGuide", arguments: "{}" },
        },
      ],
    });
    chunk({}, "tool_calls");
  } else {
    chunk({ reasoning: "Now I can use the guide result." });
    // Separate deltas exercise paragraph assembly rather than one-shot output.
    chunk({ content: "The guide explains " });
    await new Promise((resolve) => setTimeout(resolve, 100));
    chunk({ content: "how chat works.\n\n" });
    await new Promise((resolve) => setTimeout(resolve, 500));
    chunk({ content: "The final paragraph stays visible." });
    if (interrupted) {
      res.write(
        `data: ${JSON.stringify({ error: { message: "Synthetic stream interruption", code: 500 } })}\n\n`,
      );
    } else {
      chunk({}, "stop");
    }
  }
  res.end("data: [DONE]\n\n");
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === "GET" && req.url === "/health") {
      json(res, 200, { ok: true });
      return;
    }

    if (req.method === "POST" && req.url?.includes("/embeddings")) {
      const body = await readJson(req);
      const inputs = Array.isArray(body.input) ? body.input : [body.input ?? ""];
      json(res, 200, {
        object: "list",
        model: typeof body.model === "string" ? body.model : "e2e-embedding",
        data: inputs.map((_, index) => ({
          object: "embedding",
          index,
          embedding: embeddingVector(),
        })),
      });
      return;
    }

    if (req.method === "POST" && req.url?.includes("/rerank")) {
      const body = await readJson(req);
      const documents = Array.isArray(body.documents) ? body.documents : [];
      json(res, 200, {
        results: documents.map((_, index) => ({
          index,
          relevance_score: 1 - index / 100,
        })),
      });
      return;
    }

    if (req.method === "POST" && req.url?.includes("/chat/completions")) {
      const body = await readJson(req);
      if (body.stream) {
        if (
          Array.isArray(body.messages) &&
          body.messages.some(
            (message) =>
              isJsonObject(message) &&
              message.role === "user" &&
              typeof message.content === "string" &&
              message.content.includes("E2E ordered chat"),
          )
        ) {
          await streamOrderedChat(res, body.messages);
          return;
        }
        streamChat(res);
        return;
      }
      const fixture = Array.isArray(body.messages) ? canvasRetrieval(body.messages) : undefined;
      json(res, 200, {
        id: "e2e-chat",
        object: "chat.completion",
        choices: [
          {
            index: 0,
            ...(fixture ?? {
              message: { role: "assistant", content: "E2E fake answer." },
              finish_reason: "stop",
            }),
          },
        ],
      });
      return;
    }

    json(res, 404, { error: "not found" });
  } catch (error: unknown) {
    json(res, 500, {
      error: error instanceof Error ? error.message : String(error),
    });
  }
});

server.listen(port, "0.0.0.0", () => {
  console.log(`[e2e-fake-ai] listening on ${port}`);
});
