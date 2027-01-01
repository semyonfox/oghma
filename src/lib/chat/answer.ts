import { generateText, streamText, type ModelMessage } from "ai";
import logger from "@/lib/logger";
import { buildLlmCall } from "@/lib/chat/build-stream";
import { streamFinalAnswer } from "@/lib/chat/final-answer";
import {
  appendChatGenerationText,
  applyChatGenerationEvent,
  buildChatGenerationFromSteps,
  buildChatGenerationMetadata,
  closeChatThinkingWindow,
  createChatGenerationResult,
  finalizeChatGenerationResult,
  finishChatGenerationStep,
  flushChatGenerationText,
  type ChatGenerationResult,
} from "@/lib/chat/generation-result";
import type {
  ChatGenerationAssistantOutput,
  ChatGenerationPayload,
} from "@/lib/chat/generation-store";
import type { createParagraphSseWriter } from "@/lib/chat/paragraph-stream";
import { prepareChatGeneration } from "@/lib/chat/prepare-generation";
import {
  sendThinking,
  sendToken,
  sendToolCall,
  sendToolResult,
} from "@/lib/chat/stream-events";
import { TOOL_CALL_LIMIT_USER_MESSAGE } from "@/lib/chat/tool-budget";
import { interruptRunningTools, type MessageMetadata } from "@/lib/chat/types";

export const INTERRUPTED_MESSAGE =
  "Response interrupted while generating. Partial output was saved.";

type AnswerWriter = ReturnType<typeof createParagraphSseWriter>;

/** One answer in progress. `generation` is replaced as it grows, so a failed call keeps what arrived. */
export interface ChatAnswer {
  llm: Awaited<ReturnType<typeof buildLlmCall>>;
  sources: { id: string; title: string }[];
  retrieval: Awaited<ReturnType<typeof prepareChatGeneration>>["retrieval"];
  fallback: ChatGenerationAssistantOutput;
  generation: ChatGenerationResult;
}

export async function startChatAnswer(
  request: Omit<ChatGenerationPayload, "respectPrivacySignal">,
): Promise<ChatAnswer> {
  const { scope, useRag } = request;
  const prepared = await prepareChatGeneration({
    useRag,
    scopedNoteIds: scope.scopedNoteIds,
    sessionContext: scope.sessionContext,
  });
  const llm = await buildLlmCall({
    userId: request.userId,
    sessionId: request.sessionId,
    ...scope,
    message: request.message,
    systemPrompt: prepared.systemPrompt,
    sessionMemoryPrompt: prepared.sessionMemoryPrompt,
    thinkingMode: request.thinkingMode,
    retrievalEnabled: useRag,
    clientDateTime: request.clientDateTime,
  });
  const { uniqueSources: sources, fallbackReply, initialParts } = prepared;
  return {
    llm,
    sources,
    retrieval: prepared.retrieval,
    fallback: {
      content: fallbackReply,
      parts: [...initialParts, { type: "text", text: fallbackReply }],
      sources,
    },
    generation: createChatGenerationResult(initialParts),
  };
}

function modelCall({ llm }: ChatAnswer, abortSignal: AbortSignal) {
  if (!llm.model) throw new Error("No chat model is set up");
  return { model: llm.model, abortSignal, ...llm.llmCallOptions };
}

/** Streams the model's steps to the writer. Resolves to null when `signal` stopped the stream. */
export async function streamChatAnswer(
  answer: ChatAnswer,
  signal: AbortSignal,
  writer: AnswerWriter,
): Promise<ModelMessage[] | null> {
  const result = streamText(modelCall(answer, signal));
  for await (const part of result.fullStream) {
    if (
      part.type === "text-end" ||
      part.type === "reasoning-end" ||
      part.type === "finish-step"
    )
      writer.flushText();
    const update = applyChatGenerationEvent(answer.generation, part);
    answer.generation = update.result;
    const { effect } = update;
    if (effect.type === "thinking") sendThinking(writer, effect.text);
    else if (effect.type === "text") sendToken(writer, effect.text);
    else if (effect.type === "tool-call")
      sendToolCall(writer, effect.toolName, effect.toolCallId, effect.detail);
    else if (effect.type === "tool-result")
      sendToolResult(
        writer,
        effect.toolCallId,
        effect.detail,
        effect.status,
        effect.notes,
        effect.actionId,
      );
    else if (effect.type === "abort") {
      if (signal.aborted) return null;
      throw new Error("Provider stream aborted");
    } else if (effect.type === "error") {
      throw effect.error instanceof Error
        ? effect.error
        : new Error(String(effect.error));
    }
  }
  return (await result.response).messages;
}

export async function generateChatAnswer(
  answer: ChatAnswer,
  signal: AbortSignal,
): Promise<ModelMessage[]> {
  const result = await generateText(modelCall(answer, signal));
  answer.generation = buildChatGenerationFromSteps(
    answer.generation.parts,
    result.steps,
  );
  return result.response.messages;
}

export async function finishChatAnswer(
  answer: ChatAnswer,
  responseMessages: ModelMessage[],
  abortSignal: AbortSignal,
  writer?: AnswerWriter,
): Promise<MessageMetadata> {
  const { llm } = answer;
  const finalize = () => {
    const finalization = finalizeChatGenerationResult(
      answer.generation,
      llm.maxToolSteps,
    );
    answer.generation = finalization.result;
    return finalization;
  };
  const finalization = finalize();
  const { stepCount, toolCallCount } = answer.generation;

  if (finalization.kind === "invalid") throw new Error(finalization.error);
  if (finalization.kind === "tool-call-limit") {
    logger.warn("Chat answer hit the tool-call limit", { stepCount, toolCallCount });
    if (writer) sendToken(writer, finalization.delta);
    return buildChatGenerationMetadata(answer.generation, {
      partial: true,
      error: TOOL_CALL_LIMIT_USER_MESSAGE,
      toolCallLimitHit: true,
    });
  }
  if (finalization.kind === "synthesize-final-answer") {
    logger.warn("Chat model returned reasoning without an answer", { stepCount, toolCallCount });
    const { model, instructions, messages, maxOutputTokens } = modelCall(answer, abortSignal);
    const finalAnswer = await streamFinalAnswer({
      model,
      abortSignal,
      instructions,
      messages: [...messages, ...responseMessages],
      maxOutputTokens,
      onTextDelta(text) {
        answer.generation = appendChatGenerationText(answer.generation, text);
        if (writer) sendToken(writer, text);
      },
    });
    answer.generation = finishChatGenerationStep(
      answer.generation,
      finalAnswer.finishReason,
      finalAnswer.rawFinishReason,
    );
    if (finalize().kind !== "complete") {
      throw new Error("Model returned no answer after final synthesis");
    }
  }
  return buildChatGenerationMetadata(answer.generation);
}

/** What to save of an answer that stopped early, or null when nothing arrived. */
export function partialChatAnswer(
  answer: ChatAnswer | null,
  error: string,
  { cancelled = false } = {},
): ChatGenerationAssistantOutput | null {
  if (!answer) return null;
  const generation = flushChatGenerationText(
    closeChatThinkingWindow(answer.generation),
  );
  if (!generation.parts.length) return null;
  const parts = interruptRunningTools(generation.parts);
  return {
    content: generation.reply,
    parts: cancelled ? parts : [...parts, { type: "error", text: error }],
    sources: answer.sources,
    metadata: buildChatGenerationMetadata(generation, {
      partial: true,
      error,
      ...(cancelled && { cancelled }),
    }),
  };
}
