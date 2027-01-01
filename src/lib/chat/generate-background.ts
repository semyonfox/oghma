import { PersonalAiError } from "@/lib/personal-ai-keys";
import { getActiveSpan, SPAN_STATUS_ERROR } from "@sentry/core";
import { createParagraphSseWriter } from "@/lib/chat/paragraph-stream";
import logger from "@/lib/logger";
import { Metrics } from "@/lib/metrics";
import {
  finishChatAnswer,
  INTERRUPTED_MESSAGE,
  partialChatAnswer,
  startChatAnswer,
  streamChatAnswer,
  type ChatAnswer,
} from "@/lib/chat/answer";
import {
  sendConnected,
  sendMeta,
  sendToken,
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
  const transport = createBufferedSseWriter((sse) =>
    appendChatGenerationEvent(generationId, sse),
  );
  const writer = createParagraphSseWriter(transport);
  const startedAt = Date.now();
  // set once the model call is ready, so a failure or a stop can save what arrived
  let answer: ChatAnswer | null = null;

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

  let cancelFinalized = false;
  let durablyFinalized = false;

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
    const partial = partialChatAnswer(
      answer,
      abortReason === "disconnected" ? "Interrupted — you left the chat" : "Stopped",
      { cancelled: true },
    );
    if (!(await settleGeneration("cancelled", partial))) return;
    await finishEventDelivery();
    logger.info("Background chat generation cancelled", {
      generationId,
      sessionId,
      reason: abortReason ?? "stopped",
      elapsedMs: Date.now() - startedAt,
      replyLength: partial?.content.length ?? 0,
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
    answer = await startChatAnswer(payload);
    sendMeta(
      writer,
      sessionId,
      answer.sources,
      answer.retrieval,
      payload.useRag,
      answer.llm.llmAvailable,
    );

    if (!answer.llm.model) {
      sendToken(writer, answer.fallback.content);
      if (await settleGeneration("completed", answer.fallback)) await finishEventDelivery();
      return;
    }
    if (abortReason) {
      await finishCancelled();
      return;
    }

    const t0 = Date.now();
    const messages = await streamChatAnswer(answer, abortController.signal, writer);
    if (leaseLost) return;
    if (!messages || abortController.signal.aborted) {
      await finishCancelled();
      return;
    }
    const metadata = await finishChatAnswer(answer, messages, abortController.signal, writer);
    const { reply, parts } = answer.generation;
    if (
      !(await settleGeneration("completed", {
        content: reply,
        parts,
        sources: answer.sources,
        metadata,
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
      replyLength: reply.length,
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
    const keyFailure = PersonalAiError.from(error)?.userMessage;
    const detail = error instanceof Error ? error.message : String(error);
    logger.error("Background chat generation failed", {
      generationId,
      sessionId,
      error,
      elapsedMs: Date.now() - startedAt,
      stepCount: answer?.generation.stepCount ?? 0,
      toolCallCount: answer?.generation.toolCallCount ?? 0,
      finishReason: answer?.generation.finishReason,
      replyLength: answer?.generation.reply.length ?? 0,
      thinkingLength: answer?.generation.thinking.length ?? 0,
    });
    const interrupted = keyFailure ?? INTERRUPTED_MESSAGE;
    const partial = partialChatAnswer(answer, interrupted);
    if (partial) {
      if (!(await settleGeneration("failed", partial))) return;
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
    await answer?.llm.canvasMcpClient?.close().catch(() => {});
  }
}
