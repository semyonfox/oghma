import { PersonalOpenRouterKeyError } from "@/lib/openrouter-key";
import { streamText, type ModelMessage } from "ai";
import { getActiveSpan, SPAN_STATUS_ERROR } from "@sentry/core";
import { createParagraphSseWriter } from "@/lib/chat/paragraph-stream";
import { interruptRunningTools } from "@/lib/chat/types";
import logger from "@/lib/logger";
import { Metrics } from "@/lib/metrics";
import { buildLlmCall } from "@/lib/chat/build-stream";
import { prepareChatGeneration } from "@/lib/chat/prepare-generation";
import { streamFinalAnswer } from "@/lib/chat/final-answer";
import { TOOL_CALL_LIMIT_USER_MESSAGE } from "@/lib/chat/tool-budget";
import {
  appendChatGenerationText,
  applyChatGenerationEvent,
  buildChatGenerationMetadata,
  closeChatThinkingWindow,
  createChatGenerationResult,
  finalizeChatGenerationResult,
  finishChatGenerationStep,
  flushChatGenerationText,
} from "@/lib/chat/generation-result";
import {
  sendConnected,
  sendMeta,
  sendToken,
  sendThinking,
  sendToolCall,
  sendToolResult,
  sendDone,
  sendError,
} from "@/lib/chat/stream-events";
import {
  appendChatGenerationEvent,
  claimChatGeneration,
  failChatGeneration,
  finalizeChatGeneration,
  heartbeatChatGeneration,
  isChatGenerationCancelRequested,
  requeueChatGeneration,
  resetChatGenerationEvents,
} from "@/lib/chat/generation-store";
import {
  hasFreshChatPresence,
  resolveAbortReason,
  type AbortReason,
} from "@/lib/chat/presence";
import { toSseEvent } from "@/lib/chat/sse";
import { createBufferedSseWriter } from "@/lib/chat/redis-event-writer";
import { workerShuttingDown } from "@/lib/worker/shutdown";

const WATCHDOG_INTERVAL_MS = 5_000;

export async function processChatGeneration(
  generationId: string,
  attempt = 1,
  maxAttempts = 1,
): Promise<void> {
  const claim = await claimChatGeneration(generationId);
  if (!claim) return;

  const { generation: claimedGeneration, leaseToken, resumed } = claim;
  const payload = claimedGeneration.request_payload;
  if (!payload) {
    logger.warn("chat generation failed: replay inputs expired", { generationId });
    // throwing here would leave the row leased, and recovery would claim it again forever
    await failChatGeneration(
      generationId,
      "Chat generation replay inputs have expired",
      leaseToken,
    );
    return;
  }
  const { user_id: userId, session_id: sessionId } = claimedGeneration;
  if (payload.userId !== userId || payload.sessionId !== sessionId) {
    logger.error("chat generation failed: replay owner mismatch", { generationId });
    await failChatGeneration(generationId, "Chat generation replay owner mismatch", leaseToken);
    return;
  }
  const { message, useRag, thinkingMode } = payload;
  const scope = payload.scope;
  const transport = createBufferedSseWriter((sse) =>
    appendChatGenerationEvent(generationId, sse),
  );
  const writer = createParagraphSseWriter(transport);
  const startedAt = Date.now();
  let canvasMcpClient:
    Awaited<ReturnType<typeof buildLlmCall>>["canvasMcpClient"] | undefined;

  // Watchdog: aborts the LLM stream on explicit stop or real disconnect.
  // A user who never had browser presence (pure API usage) is never
  // disconnect-cancelled — only the explicit cancel flag applies to them.
  const abortController = new AbortController();
  let abortReason: AbortReason = null;
  let leaseLost = false;
  // another worker may already own the replay stream, so queued appends must not land on it
  const loseLease = (): void => {
    leaseLost = true;
    transport.discard();
    abortController.abort();
  };
  let sawPresence = false;
  let firstAbsentAt: number | null = null;
  let watchdogBusy = false;
  const watchdogTick = async (): Promise<void> => {
    if (watchdogBusy || abortReason) return;
    watchdogBusy = true;
    try {
      const leaseRenewed = await heartbeatChatGeneration(
        generationId,
        leaseToken,
      );
      if (!leaseRenewed) {
        loseLease();
        return;
      }
      const cancelRequested = await isChatGenerationCancelRequested(generationId);
      const present = cancelRequested ? false : await hasFreshChatPresence(userId);
      if (present) {
        sawPresence = true;
        firstAbsentAt = null;
      } else if (firstAbsentAt === null) {
        firstAbsentAt = Date.now();
      }
      const reason = resolveAbortReason({
        cancelRequested,
        present,
        sawPresence,
        firstAbsentAt,
        now: Date.now(),
      });
      if (reason) {
        abortReason = reason;
        abortController.abort();
      }
    } catch {
      // presence/redis hiccups must never abort a generation
    } finally {
      watchdogBusy = false;
    }
  };
  const watchdog = setInterval(() => void watchdogTick(), WATCHDOG_INTERVAL_MS);
  void watchdogTick();

  // Assigned once streamed state exists so the catch path can persist the
  // partial answer; before that a cancel simply finishes with no message.
  let finalizeCancelled: (() => Promise<void>) | null = null;
  let cancelFinalized = false;
  let durablyFinalized = false;
  let generation = createChatGenerationResult();
  let sources: { id: string; title: string }[] = [];

  const settleGeneration = async (
    status: "completed" | "cancelled" | "failed",
    output: Parameters<typeof finalizeChatGeneration>[3],
  ): Promise<boolean> => {
    const settled = await finalizeChatGeneration(
      generationId,
      leaseToken,
      status,
      output,
    );
    if (!settled) {
      loseLease();
      logger.warn("Chat generation lease was lost before finalization", {
        generationId,
        sessionId,
        status,
      });
      return false;
    }
    durablyFinalized = true;
    return true;
  };

  const finishEventDelivery = async (): Promise<void> => {
    sendDone(writer);
    try {
      await transport.flush();
    } catch (error) {
      // The answer is already committed. A Redis outage can interrupt replay,
      // but it must not run the model again or insert a second message.
      logger.error("Durable chat answer completed but event delivery failed", {
        generationId,
        sessionId,
        error,
      });
    }
  };

  const finishCancelled = async (): Promise<void> => {
    if (cancelFinalized) return;
    cancelFinalized = true;
    if (finalizeCancelled) {
      await finalizeCancelled();
      return;
    }
    if (!(await settleGeneration("cancelled", null))) return;
    await finishEventDelivery();
    logger.info("Background chat generation cancelled", {
      generationId,
      sessionId,
      reason: abortReason ?? "stopped",
      elapsedMs: Date.now() - startedAt,
    });
  };

  try {
    if (await isChatGenerationCancelRequested(generationId)) {
      await finishCancelled();
      return;
    }
    // a recovery rerun arrives as a fresh BullMQ job with attempt 1, so the
    // attempt number cannot tell it apart from a first run; started_at can
    if (resumed) {
      await resetChatGenerationEvents(generationId);
      await appendChatGenerationEvent(generationId, toSseEvent("reset", {}));
    }
    sendConnected(writer);
    const sessionContext = scope.sessionContext;
    const {
      systemPrompt,
      sessionMemoryPrompt,
      uniqueSources,
      retrieval,
      initialParts,
      fallbackReply,
    } = await prepareChatGeneration({
      useRag,
      scopedNoteIds: scope.scopedNoteIds,
      sessionContext,
    });

    sources = uniqueSources;
    const llm = await buildLlmCall({
      userId,
      sessionId,
      sessionContext,
      scopedNoteIds: scope.scopedNoteIds,
      scopedInputNoteIds: scope.scopedInputNoteIds,
      history: scope.history,
      message,
      systemPrompt,
      sessionMemoryPrompt,
      thinkingMode,
      retrievalEnabled: useRag,
      clientDateTime: payload.clientDateTime,
    });
    canvasMcpClient = llm.canvasMcpClient;

    sendMeta(
      writer,
      sessionId,
      uniqueSources,
      retrieval,
      useRag,
      llm.llmAvailable,
    );

    if (!llm.model) {
      sendToken(writer, fallbackReply);
      const settled = await settleGeneration("completed", {
        content: fallbackReply,
        parts: [...initialParts, { type: "text", text: fallbackReply }],
        sources: uniqueSources,
      });
      if (!settled) return;
      await finishEventDelivery();
      return;
    }

    const t0 = Date.now();
    generation = createChatGenerationResult(initialParts);
    let responseMessages: ModelMessage[] = [];

    finalizeCancelled = async () => {
      generation = flushChatGenerationText(closeChatThinkingWindow(generation));
      generation = {
        ...generation,
        parts: interruptRunningTools(generation.parts),
      };
      const hasOutput =
        generation.reply.trim().length > 0 || generation.parts.length > 0;
      const settled = await settleGeneration(
        "cancelled",
        hasOutput
          ? {
              content: generation.reply,
              parts: generation.parts,
              sources: uniqueSources,
              metadata: buildChatGenerationMetadata(generation, {
                partial: true,
                cancelled: true,
                error:
                  abortReason === "disconnected"
                    ? "Interrupted — you left the chat"
                    : "Stopped",
              }),
            }
          : null,
      );
      if (!settled) return;
      await finishEventDelivery();
      logger.info("Background chat generation cancelled", {
        generationId,
        sessionId,
        reason: abortReason ?? "stopped",
        elapsedMs: Date.now() - startedAt,
        replyLength: generation.reply.length,
      });
    };

    if (abortReason) {
      await finishCancelled();
      return;
    }

    const result = streamText({
      model: llm.model,
      abortSignal: abortController.signal,
      ...llm.llmCallOptions,
    });
    for await (const part of result.fullStream) {
      if (
        part.type === "text-end" ||
        part.type === "reasoning-end" ||
        part.type === "finish-step"
      )
        writer.flushText();
      const update = applyChatGenerationEvent(generation, part);
      generation = update.result;
      if (update.effect.type === "thinking") {
        sendThinking(writer, update.effect.text);
      } else if (update.effect.type === "text") {
        sendToken(writer, update.effect.text);
      } else if (update.effect.type === "tool-call") {
        sendToolCall(
          writer,
          update.effect.toolName,
          update.effect.toolCallId,
          update.effect.detail,
        );
      } else if (update.effect.type === "tool-result") {
        sendToolResult(
          writer,
          update.effect.toolCallId,
          update.effect.detail,
          update.effect.status,
          update.effect.notes,
          update.effect.actionId,
        );
      } else if (update.effect.type === "abort") {
        if (!abortController.signal.aborted)
          throw new Error("Provider stream aborted");
        break;
      } else if (update.effect.type === "error") {
        throw update.effect.error instanceof Error
          ? update.effect.error
          : new Error(String(update.effect.error));
      }
    }
    if (leaseLost) return;
    if (abortReason || abortController.signal.aborted) {
      await finishCancelled();
      return;
    }
    responseMessages = (await result.response).messages;
    let finalization = finalizeChatGenerationResult(
      generation,
      llm.maxToolSteps,
    );
    generation = finalization.result;
    let outputMetadata;

    if (finalization.kind === "tool-call-limit") {
      sendToken(writer, finalization.delta);
      outputMetadata = buildChatGenerationMetadata(generation, {
        partial: true,
        error: TOOL_CALL_LIMIT_USER_MESSAGE,
        toolCallLimitHit: true,
      });
    } else {
      if (finalization.kind === "invalid") {
        throw new Error(finalization.error);
      }
      if (finalization.kind === "synthesize-final-answer") {
        const finalAnswer = await streamFinalAnswer({
          model: llm.model,
          abortSignal: abortController.signal,
          instructions: llm.llmCallOptions.instructions,
          messages: [...llm.llmCallOptions.messages, ...responseMessages],
          maxOutputTokens: llm.llmCallOptions.maxOutputTokens,
          onTextDelta(text) {
            generation = appendChatGenerationText(generation, text);
            sendToken(writer, text);
          },
        });
        generation = finishChatGenerationStep(
          generation,
          finalAnswer.finishReason,
          finalAnswer.rawFinishReason,
        );
        finalization = finalizeChatGenerationResult(
          generation,
          llm.maxToolSteps,
        );
        generation = finalization.result;
        if (finalization.kind !== "complete") {
          throw new Error("Model returned no answer after final synthesis");
        }
      }
      outputMetadata = buildChatGenerationMetadata(generation);
    }

    if (
      !(await settleGeneration("completed", {
        content: generation.reply,
        parts: generation.parts,
        sources: uniqueSources,
        metadata: outputMetadata,
      }))
    ) {
      return;
    }

    void Metrics.llmLatency(Date.now() - t0);
    await finishEventDelivery();
    logger.info("Background chat generation completed", {
      generationId,
      sessionId,
      elapsedMs: Date.now() - startedAt,
      replyLength: generation.reply.length,
    });
  } catch (error) {
    if (durablyFinalized) {
      logger.error("Post-finalization chat delivery failed", {
        generationId,
        sessionId,
        error,
      });
      return;
    }
    if (leaseLost) {
      logger.warn("Stopped chat worker after losing its generation lease", {
        generationId,
        sessionId,
      });
      return;
    }
    // A watchdog abort surfaces as an AbortError (or an SDK error part) —
    // that's a clean cancel, not a failure: persist the partial, no retry.
    if (abortReason || abortController.signal.aborted) {
      try {
        await finishCancelled();
      } catch (cancelError) {
        logger.error("Failed to finalize cancelled chat generation", {
          generationId,
          sessionId,
          error: cancelError,
        });
      }
      return;
    }
    // a deploy closing this worker's connections is not the answer failing.
    // leaving the lease to expire lets recovery regenerate it on another worker
    if (workerShuttingDown()) {
      logger.warn("Chat generation interrupted by worker shutdown; left for recovery", {
        generationId,
        sessionId,
      });
      transport.discard();
      return;
    }
    void Metrics.llmError();
    // partial failures return normally so the queue does not rerun completed tools
    getActiveSpan()?.setStatus({
      code: SPAN_STATUS_ERROR,
      message: "internal_error",
    });
    const keyFailure = PersonalOpenRouterKeyError.from(error)?.userMessage;
    const detail = error instanceof Error ? error.message : String(error);
    logger.error("Background chat generation failed", {
      generationId,
      sessionId,
      error,
      elapsedMs: Date.now() - startedAt,
      stepCount: generation.stepCount,
      toolCallCount: generation.toolCallCount,
      finishReason: generation.finishReason,
      replyLength: generation.reply.length,
      thinkingLength: generation.thinking.length,
    });
    generation = flushChatGenerationText(closeChatThinkingWindow(generation));
    const hasOutput =
      generation.parts.length > 0 ||
      generation.reply.length > 0 ||
      generation.thinking.length > 0;
    if (hasOutput) {
      const interrupted = keyFailure ??
        "Response interrupted while generating. Partial output was saved.";
      const settled = await settleGeneration("failed", {
        content: generation.reply,
        parts: [
          ...interruptRunningTools(generation.parts),
          { type: "error", text: interrupted },
        ],
        sources,
        metadata: buildChatGenerationMetadata(generation, {
          partial: true,
          error: interrupted,
        }),
      });
      if (!settled) return;
      sendError(writer, interrupted);
      await transport.flush().catch(() => {});
      return;
    }
    if (keyFailure) {
      const failed = await failChatGeneration(generationId, keyFailure, leaseToken);
      if (!failed) return;
      sendError(writer, keyFailure);
      await transport.flush().catch(() => {});
      return;
    }
    if (attempt < maxAttempts) {
      const requeued = await requeueChatGeneration(
        generationId,
        detail,
        leaseToken,
      );
      if (!requeued) return;
    } else {
      const failed = await failChatGeneration(generationId, detail, leaseToken);
      if (!failed) return;
      sendError(writer, "Failed to generate response");
      await transport.flush().catch(() => {});
    }
    throw error;
  } finally {
    writer.dispose();
    clearInterval(watchdog);
    await canvasMcpClient?.close().catch(() => {});
  }
}
