"use client";

import { FC, memo, useState } from "react";
import {
  CheckIcon,
  ChevronDownIcon,
  ClipboardDocumentIcon,
  SparklesIcon,
} from "@heroicons/react/24/outline";
import { toast } from "sonner";
import type { Message } from "./chat-interface";
import ActionConfirmation from "./action-confirmation";
import ChatMarkdown from "./chat-markdown";
import { WorkLog, collectNoteActivity } from "./tool-call-pill";
import { partitionMessageParts } from "@/lib/chat/types";
import useI18n from "@/lib/notes/hooks/use-i18n";
import { copyText } from "@/lib/clipboard";
import { IconSwap } from "@/components/icon-swap";

const AssistantBody: FC<{
  message: Message;
  active: boolean;
  compact?: boolean;
}> = ({ message, active, compact = false }) => {
  const parts = message.parts?.length
    ? message.parts
    : message.content
      ? [{ type: "text" as const, text: message.content }]
      : [];
  const presentation = partitionMessageParts(parts);
  const answer = presentation.answer.filter((part) => part.type === "text");
  const errors = parts.filter((part) => part.type === "error");
  return (
    <>
      <WorkLog
        parts={parts}
        searchContext={message.searchContext}
        active={active}
        hasAnswer={presentation.answerText.trim().length > 0}
      />
      {parts
        .filter((part) => part.type === "tool" && part.actionId)
        .map((part, index) =>
          part.type === "tool" && part.actionId ? (
            <ActionConfirmation
              key={`action-${index}`}
              actionId={part.actionId}
            />
          ) : null,
        )}
      {answer.map((part, index) => (
        <div
          key={index}
          className={
            compact
              ? "px-0.5 text-base leading-relaxed text-text lg:text-sm [--md-text-muted:var(--color-text)] [&_sup_a]:rounded-full [&_sup_a]:bg-accent-soft [&_sup_a]:px-1 [&_sup_a]:py-px [&_sup_a]:font-medium [&_sup_a]:text-accent-soft-text"
              : "font-serif text-[1.0625rem] leading-[1.75] text-text [--md-text-muted:var(--color-text)] [&_sup_a]:rounded-full [&_sup_a]:bg-accent-soft [&_sup_a]:px-1 [&_sup_a]:py-px [&_sup_a]:font-medium [&_sup_a]:text-accent-soft-text"
          }
        >
          <ChatMarkdown>{part.text}</ChatMarkdown>
        </div>
      ))}
      {errors.map((part, index) => (
        <div
          key={`error-${index}`}
          className="my-1 rounded-radius-md border border-error-500/25 bg-error-500/10 px-2.5 py-2 text-xs text-error-700 dark:text-error-300"
        >
          {part.text}
        </div>
      ))}
    </>
  );
};

function presentAssistantMessage(message: Message) {
  const structured = Boolean(message.parts?.length);
  const presentation = partitionMessageParts(message.parts);
  return {
    ...presentation,
    answer: structured ? presentation.answer : undefined,
    answerText: structured ? presentation.answerText : message.content,
    hasAnswer: structured
      ? presentation.answer.length > 0
      : message.content.trim().length > 0,
  };
}

// relevance level from cosine distance
function relevanceLabel(
  distance: number,
  t: (key: string, params?: Record<string, unknown>) => string,
): { label: string; color: string } {
  if (distance < 0.3) return { label: t("high"), color: "font-medium text-text-secondary" };
  if (distance < 0.5) return { label: t("medium"), color: "text-text-tertiary" };
  return { label: t("low"), color: "text-text-tertiary opacity-70" };
}

// collapsible sources block — clean list, full note titles
const SourcesBlock: FC<{
  sources: { id: string; title: string }[];
  retrieval?: Message["retrieval"];
}> = ({ sources, retrieval }) => {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  if (!sources || sources.length === 0) return null;

  // build relevance map from retrieval data
  const relMap = new Map<string, number>();
  if (retrieval) {
    for (const f of retrieval.usedFiles) relMap.set(f.id, 0.1);
    for (const f of retrieval.semanticHits) {
      if (!relMap.has(f.id)) relMap.set(f.id, 0.4);
    }
  }

  const count = sources.length;

  return (
    <div className="overflow-hidden rounded-radius-lg border border-border bg-surface">
      <button
        type="button"
        onClick={() => setExpanded(!expanded)}
        aria-expanded={expanded}
        className="flex min-h-11 w-full items-center justify-between px-3 py-2 text-left transition-colors hover:bg-subtle lg:min-h-0"
      >
        <span className="text-xs text-text-tertiary">
          <span className="font-medium text-text-secondary">
            {t(count === 1 ? "{count} source" : "{count} sources", {
              count,
            })}
          </span>{" "}
          {t("used")}
        </span>
        <ChevronDownIcon
          className={`w-3 h-3 text-text-tertiary flex-shrink-0 transition-transform ${expanded ? "rotate-180" : ""}`}
        />
      </button>
      {expanded && (
        <div className="border-t border-border-subtle">
          {sources.map((s) => {
            const distance = relMap.get(s.id);
            const rel = distance != null ? relevanceLabel(distance, t) : null;
            return (
              <a
                key={s.id}
                href={`/notes/${s.id}`}
                className="flex items-center gap-2.5 border-b border-border-subtle px-3 py-2 transition-colors last:border-b-0 hover:bg-subtle"
              >
                <span aria-hidden="true" className="h-1.5 w-1.5 flex-shrink-0 rounded-full bg-accent" />
                <span className="flex-1 text-xs text-text-secondary truncate">
                  {s.title || t("Untitled")}
                </span>
                {rel && (
                  <span className={`text-xs ${rel.color} flex-shrink-0`}>
                    {rel.label}
                  </span>
                )}
              </a>
            );
          })}
        </div>
      )}
    </div>
  );
};

// the icon flips to a check on tap so the copy feels instant, and flips back
// with an error toast only if the clipboard refused
const CopyMessageButton: FC<{ content: string }> = ({ content }) => {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    if (copied || !content.trim()) return;
    setCopied(true);
    if (!(await copyText(content))) {
      setCopied(false);
      toast.error(t("Couldn't copy"));
      return;
    }
    window.setTimeout(() => setCopied(false), 1200);
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      className={`touch-target-44 inline-flex items-center justify-center rounded-radius-sm transition-colors hover:opacity-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent/40 ${copied ? "text-success-700 opacity-100 dark:text-success-400" : "text-text-tertiary opacity-70 hover:text-text-secondary"}`}
      aria-label={copied ? t("Copied") : t("Copy message")}
      title={copied ? t("Copied") : t("Copy message")}
    >
      <IconSwap
        swapped={copied}
        from={<ClipboardDocumentIcon className="w-3 h-3" />}
        to={<CheckIcon className="w-3 h-3" />}
      />
    </button>
  );
};

// full-page message bubble
const FullMessageBubbleComponent: FC<{
  message: Message;
  sessionId?: string | null;
  isStreaming?: boolean;
}> = ({ message: m, isStreaming = false }) => {
  const { t } = useI18n();
  const hasContent = m.content.trim().length > 0;

  if (m.role === "user") {
    return (
      <div data-chat-message className="flex justify-end">
        <div className="group/msg min-w-0 max-w-[90%]">
          <div className="rounded-radius-xl px-3.5 py-2 text-base leading-relaxed lg:text-sm bg-text text-background [&_*]:text-inherit! [--md-inline-code-bg:rgb(127_127_127/0.25)] [--md-link:inherit] [--md-link-hover:inherit]">
            <ChatMarkdown>{m.content}</ChatMarkdown>
          </div>
          <div className="mt-0.5 flex items-center justify-end gap-1.5 text-xs text-text-tertiary">
            {hasContent && (
              <span className="opacity-100 transition-opacity duration-150 lg:opacity-0 lg:group-hover/msg:opacity-100 lg:focus-within:opacity-100 pointer-coarse:opacity-100">
                <CopyMessageButton content={m.content} />
              </span>
            )}
            <p className="font-mono" suppressHydrationWarning>
              {new Date(m.timestamp).toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              })}
            </p>
          </div>
        </div>
      </div>
    );
  }

  const presentation = presentAssistantMessage(m);
  const noteActivity = collectNoteActivity(m.parts ?? [], m.searchContext);
  const hasSources = Array.isArray(m.sources) && m.sources.length > 0 &&
    noteActivity.length === 0;
  const sourceCount = hasSources ? m.sources!.length : noteActivity.length;
  const hasPartError = m.parts?.some((part) => part.type === "error");

  return (
    <div data-chat-message className="group/msg space-y-2.5">
      {sourceCount > 0 && !isStreaming && (
        <p className="flex items-center gap-1.5 text-xs text-text-secondary">
          <SparklesIcon className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
          {t("Answered from {count} of your sources", { count: sourceCount })}
        </p>
      )}
      <AssistantBody message={m} active={isStreaming} />

      {m.error && !hasPartError && (
        <div className="rounded-radius-md border border-error-500/25 bg-error-500/10 px-2.5 py-2 text-xs text-error-700 dark:text-error-300">
          {m.error}
        </div>
      )}

      {hasSources && (
        <SourcesBlock sources={m.sources!} retrieval={m.retrieval} />
      )}

      <div className="flex items-center gap-1.5 text-xs text-text-tertiary">
        <p className="font-mono" suppressHydrationWarning>
          {new Date(m.timestamp).toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
          })}
        </p>
        {presentation.answerText.trim() && (
          <span className="opacity-100 transition-opacity duration-150 lg:opacity-0 lg:group-hover/msg:opacity-100 lg:focus-within:opacity-100 pointer-coarse:opacity-100">
            <CopyMessageButton content={presentation.answerText} />
          </span>
        )}
      </div>
    </div>
  );
};

// memo stays: messages render from a .map that changes on every streamed token
export const FullMessageBubble = memo(FullMessageBubbleComponent);

// compact message bubble (sidebar variant)
const CompactMessageBubbleComponent: FC<{
  message: Message;
  isStreaming?: boolean;
}> = ({ message: m, isStreaming = false }) => {
  const presentation =
    m.role === "assistant" ? presentAssistantMessage(m) : null;
  const hasContent =
    m.role === "assistant"
      ? Boolean(presentation?.answerText.trim())
      : m.content.trim().length > 0;
  const hasSources = Array.isArray(m.sources) && m.sources.length > 0 &&
    collectNoteActivity(m.parts ?? [], m.searchContext).length === 0;
  const hasPartError = m.parts?.some((part) => part.type === "error");

  return (
    <div
      data-chat-message
      className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}
    >
      <div className="group/msg min-w-0 max-w-[90%] space-y-1.5">
        {m.role === "assistant" ? (
          <AssistantBody message={m} active={isStreaming} compact />
        ) : (
          <div className="rounded-radius-lg px-2.5 py-[5px] text-base leading-relaxed lg:text-sm bg-text text-background [&_*]:text-inherit! [--md-inline-code-bg:rgb(127_127_127/0.25)] [--md-link:inherit] [--md-link-hover:inherit]">
            <ChatMarkdown>{m.content}</ChatMarkdown>
          </div>
        )}

        {m.role === "assistant" && m.error && !hasPartError && (
          <div className="rounded-radius-md border border-error-500/25 bg-error-500/10 px-2.5 py-2 text-xs text-error-700 dark:text-error-300">
            {m.error}
          </div>
        )}

        {hasContent && (
          <div
            className={`flex opacity-100 transition-opacity duration-150 lg:opacity-0 lg:group-hover/msg:opacity-100 lg:focus-within:opacity-100 pointer-coarse:opacity-100 ${m.role === "user" ? "justify-end" : "justify-start"}`}
          >
            <CopyMessageButton
              content={presentation?.answerText ?? m.content}
            />
          </div>
        )}

        {m.role === "assistant" && hasSources && (
          <SourcesBlock sources={m.sources!} retrieval={m.retrieval} />
        )}
      </div>
    </div>
  );
};

export const CompactMessageBubble = memo(CompactMessageBubbleComponent);
