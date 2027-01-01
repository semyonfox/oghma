import { PersonalAiError } from "@/lib/personal-ai-keys";
import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/rate-limiter";
import { Metrics } from "@/lib/metrics";
import {
  parseJsonObject,
  requireAuth,
  tracedError,
  withErrorHandler,
} from "@/lib/api-error";
import { chatRequestSchema, validateBody } from "@/lib/validations/schemas";
import { getLlmModel, getLlmThinkingMode } from "@/lib/ai-config";
import logger from "@/lib/logger";
import { markChatGenerationFailed, persistMessage } from "@/lib/chat/session";
import { normalizeScope } from "@/lib/chat/normalize-scope";
import { normalizeClientDateTime } from "@/lib/chat/client-date-time";
import { createParagraphSseWriter } from "@/lib/chat/paragraph-stream";
import {
  finishChatAnswer,
  generateChatAnswer,
  INTERRUPTED_MESSAGE,
  partialChatAnswer,
  startChatAnswer,
  streamChatAnswer,
  type ChatAnswer,
} from "@/lib/chat/answer";
import {
  type SseWriter,
  sendConnected,
  sendMeta,
  sendToken,
  sendDone,
  sendError,
  sendHeartbeat,
} from "@/lib/chat/stream-events";
import {
  createChatGeneration,
  failChatGeneration,
  type ChatGenerationAssistantOutput,
} from "@/lib/chat/generation-store";
import { enqueueChatGeneration } from "@/lib/queue";
import { hasPrivacySignal } from "@/lib/telemetry";

const saveAnswer = (
  sessionId: string,
  { content, ...details }: ChatGenerationAssistantOutput,
) => persistMessage(sessionId, "assistant", content, details);

export const POST = withErrorHandler(async (request: NextRequest) => {
  const user = await requireAuth();
  const userId = user.user_id;
  const limited = await checkRateLimit("chat", userId);
  if (limited) return limited;

  const validation = validateBody(
    chatRequestSchema,
    await parseJsonObject(request, 512 * 1024),
  );
  if (!validation.success) return validation.response;
  const body = validation.data;
  const {
    message,
    noteId,
    noteTitle,
    noteIds = [],
    folderIds = [],
    selectedNotes = [],
    selectedFolders = [],
    sessionId,
    history: requestHistory = [],
    stream = false,
    background = false,
    thinkingMode: requestedThinkingMode,
    useRag = true,
    clientDateTime: rawClientDateTime,
  } = body;
  const requestedSessionId = sessionId ?? undefined;

  const thinkingMode = requestedThinkingMode === undefined
    ? getLlmThinkingMode()
    : requestedThinkingMode === "off" ? "off" : "auto";
  const clientDateTime = normalizeClientDateTime(rawClientDateTime);

  const openSession = async (options?: { persistUserMessage: boolean }) => {
    const scope = await normalizeScope(
      userId,
      { noteId, noteTitle, noteIds, folderIds, selectedNotes, selectedFolders },
      body,
      requestedSessionId,
      message,
      requestHistory,
      options,
    );
    return {
      userId,
      sessionId: scope.sessionId,
      message,
      scope: {
        sessionContext: scope.sessionContext,
        scopedNoteIds: scope.scopedNoteIds,
        scopedInputNoteIds: scope.scopedInputNoteIds,
        history: scope.history,
      },
      useRag,
      thinkingMode,
      clientDateTime,
    };
  };

  if (stream && background) {
    const chat = await openSession({ persistUserMessage: false });
    const generationId = await createChatGeneration({
      ...chat,
      respectPrivacySignal: hasPrivacySignal(request),
    });
    try {
      await enqueueChatGeneration(generationId);
    } catch (error) {
      await failChatGeneration(
        generationId,
        error instanceof Error ? error.message : String(error),
      );
      throw error;
    }
    return NextResponse.json(
      { generationId, sessionId: chat.sessionId },
      { status: 202 },
    );
  }

  if (stream) {
    const chatStreamId = crypto.randomUUID();
    const startedAt = Date.now();
    let clientDisconnected = false;
    let streamClosed = false;
    let bytesSent = 0;

    // Aborts the in-flight LLM stream when the client goes away, so a dropped
    // inline connection stops billing instead of generating into the void.
    const inlineAbort = new AbortController();

    const markClientDisconnected = (reason: unknown) => {
      if (clientDisconnected) return;
      clientDisconnected = true;
      inlineAbort.abort();
      logger.warn("Chat stream client disconnected", {
        chatStreamId,
        elapsedMs: Date.now() - startedAt,
        bytesSent,
        reason:
          reason instanceof Error
            ? reason.message
            : typeof reason === "string"
              ? reason
              : String(reason ?? "unknown"),
      });
    };
    request.signal.addEventListener("abort", () =>
      markClientDisconnected("request aborted"),
    );

    return new NextResponse(
      new ReadableStream({
        start(controller) {
          void (async () => {
            const sink: SseWriter = {
              enqueue(chunk) {
                if (clientDisconnected || streamClosed) return;
                try {
                  controller.enqueue(chunk);
                  bytesSent += chunk.byteLength;
                } catch (error) {
                  markClientDisconnected(error);
                }
              },
              close() {
                if (streamClosed) return;
                streamClosed = true;
                if (clientDisconnected) return;
                try {
                  controller.close();
                } catch (error) {
                  markClientDisconnected(error);
                }
              },
            };
            const writer = createParagraphSseWriter(sink);
            let sessionId: string | null = null;
            let answer: ChatAnswer | null = null;
            let saved = false;
            let streaming = false;
            const heartbeatId = setInterval(() => {
              if (!streamClosed && !clientDisconnected) sendHeartbeat(writer);
            }, 15_000);
            try {
              logger.info("Chat stream started", {
                chatStreamId,
                userId,
                requestedSession: Boolean(requestedSessionId),
                scopedNoteCount: noteIds.length + (noteId ? 1 : 0),
                scopedFolderCount: folderIds.length,
                thinkingMode,
              });
              sendConnected(writer);

              const chat = await openSession();
              sessionId = chat.sessionId;
              answer = await startChatAnswer(chat);
              const { llm, sources, fallback } = answer;
              sendMeta(
                writer,
                sessionId,
                sources,
                answer.retrieval,
                useRag,
                llm.llmAvailable,
              );

              if (!llm.model) {
                sendToken(writer, fallback.content);
                await saveAnswer(sessionId, fallback);
              } else {
                const t0 = Date.now();
                streaming = true;
                const messages = await streamChatAnswer(answer, inlineAbort.signal, writer);
                if (!messages) throw new Error("Generation aborted: client disconnected");
                streaming = false;
                const metadata = await finishChatAnswer(answer, messages, inlineAbort.signal, writer);
                void Metrics.llmLatency(Date.now() - t0);
                const { reply, parts } = answer.generation;
                await saveAnswer(sessionId, { content: reply, parts, sources, metadata });
              }
              saved = true;
              sendDone(writer);
              const { reply, thinking, stepCount, toolCallCount, finishReason, rawFinishReason } = answer.generation;
              logger.info("Chat stream completed", {
                chatStreamId,
                sessionId,
                elapsedMs: Date.now() - startedAt,
                bytesSent,
                clientDisconnected,
                llmAvailable: llm.llmAvailable,
                replyLength: reply.length,
                thinkingLength: thinking.length,
                stepCount,
                toolCallCount,
                finishReason,
                rawFinishReason,
              });
              writer.close();
            } catch (error) {
              void Metrics.llmError();
              logger.error("Chat stream failed", {
                chatStreamId,
                error,
                model: answer?.llm.model?.modelId ?? getLlmModel(),
                thinkingMode,
                elapsedMs: Date.now() - startedAt,
                bytesSent,
                clientDisconnected,
                stepCount: answer?.generation.stepCount,
                toolCallCount: answer?.generation.toolCallCount,
              });
              const keyFailure = PersonalAiError.from(error)?.userMessage;
              const interrupted = (streaming && keyFailure) || INTERRUPTED_MESSAGE;
              if (sessionId) {
                const failedSession = sessionId;
                const partial = saved ? null : partialChatAnswer(answer, interrupted);
                if (partial) {
                  await saveAnswer(failedSession, partial).catch((persistError) =>
                    logger.error("Failed to persist interrupted LLM stream", { error: persistError }),
                  );
                }
                // persisting the user message marked the session generating;
                // with nothing (or only a partial) saved it would stay busy
                await markChatGenerationFailed(failedSession).catch((statusError) =>
                  logger.error("Failed to mark chat generation as failed", { chatStreamId, error: statusError }),
                );
              }
              sendError(writer, keyFailure ?? (streaming ? INTERRUPTED_MESSAGE : "Failed to generate response"));
              writer.close();
            } finally {
              writer.dispose();
              clearInterval(heartbeatId);
              await answer?.llm.canvasMcpClient?.close().catch(() => {});
            }
          })();
        },
        cancel(reason) {
          markClientDisconnected(reason);
        },
      }),
      {
        headers: {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
          "X-Accel-Buffering": "no",
        },
      },
    );
  }

  const chat = await openSession({ persistUserMessage: false });
  const { sessionId: chatSessionId } = chat;
  const userMessageId = await persistMessage(chatSessionId, "user", message);

  let modelCallStarted = false;
  let answer: ChatAnswer | null = null;
  try {
    answer = await startChatAnswer(chat);
    const { llm, sources, retrieval, fallback } = answer;
    if (!llm.model) {
      await saveAnswer(chatSessionId, fallback);
      return NextResponse.json({
        reply: fallback.content,
        sources,
        retrieval,
        llmAvailable: false,
        sessionId: chatSessionId,
      });
    }

    modelCallStarted = true;
    const t0 = Date.now();
    // a client that hangs up stops the provider call instead of billing on
    const messages = await generateChatAnswer(answer, request.signal);
    const metadata = await finishChatAnswer(answer, messages, request.signal);
    void Metrics.llmLatency(Date.now() - t0);
    const { reply, parts, thinking } = answer.generation;
    await saveAnswer(chatSessionId, { content: reply, parts, sources, metadata });
    return NextResponse.json({
      reply,
      parts,
      sources,
      retrieval,
      llmAvailable: true,
      ragAvailable: useRag,
      sessionId: chatSessionId,
      ...(metadata.toolCallLimitHit
        ? { partial: true, error: metadata.error, toolCallLimitHit: true }
        : { thinking: thinking || undefined }),
    });
  } catch (error) {
    await markChatGenerationFailed(chatSessionId, userMessageId).catch(
      (statusError) =>
        logger.error("Failed to mark chat generation as failed", {
          error: statusError,
        }),
    );
    if (!modelCallStarted) throw error;

    void Metrics.llmError();
    logger.error("LLM call failed", {
      error,
      model: getLlmModel(),
      thinkingMode,
    });
    const keyFailure = PersonalAiError.from(error);
    return keyFailure
      ? tracedError(keyFailure.userMessage, keyFailure.statusCode)
      : tracedError("Failed to generate response", 502);
  } finally {
    await answer?.llm.canvasMcpClient?.close().catch(() => {});
  }
});
