"use client";

import { FC, memo, useState } from "react";
import {
  CheckIcon,
  ChevronDownIcon,
  ClipboardDocumentIcon,
  SparklesIcon,
} from "@heroicons/react/24/outline";
import { toast } from "sonner";
import { translateAiError } from "@/components/ai/ai-error";
import ActionConfirmation from "./action-confirmation";
import ChatMarkdown from "./chat-markdown";
import { WorkLog, collectNoteActivity } from "./tool-call-pill";
import { partitionMessageParts, type Message } from "@/lib/chat/types";
import useI18n from "@/lib/notes/hooks/use-i18n";
import { copyText } from "@/lib/clipboard";
import { IconSwap } from "@/components/icon-swap";

const ErrorNotice: FC<{ text: string; className?: string }> = ({ text, className = "" }) => (
  <div className={`rounded-radius-md border border-error-500/25 bg-error-500/10 px-2.5 py-2 text-xs text-error-700 dark:text-error-300 ${className}`}>
    {text}
  </div>
);

const MessageTime: FC<{ timestamp: number }> = ({ timestamp }) => (
  <p className="font-mono" suppressHydrationWarning>
    {new Date(timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
  </p>
);

const showOnHover =
  "opacity-100 transition-opacity duration-150 lg:opacity-0 lg:group-hover/msg:opacity-100 lg:focus-within:opacity-100 pointer-coarse:opacity-100";
const userBubble =
  "text-base leading-relaxed lg:text-sm bg-text text-background [&_*]:text-inherit! [--md-inline-code-bg:rgb(127_127_127/0.25)] [--md-link:inherit] [--md-link-hover:inherit]";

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
  const { t } = useI18n();
  return (
    <>
      <WorkLog
        parts={parts}
        searchContext={message.searchContext}
        active={active}
        hasAnswer={presentation.answerText.trim().length > 0}
      />
      {answer.map((part, index) => (
        <div
          key={index}
          className={`${
            compact
              ? "px-0.5 text-base leading-relaxed lg:text-sm"
              : "font-serif text-[1.0625rem] leading-[1.75]"
          } text-text [--md-text-muted:var(--color-text)] [&_sup_a]:rounded-full [&_sup_a]:bg-accent-soft [&_sup_a]:px-1 [&_sup_a]:py-px [&_sup_a]:font-medium [&_sup_a]:text-accent-soft-text`}
        >
          <ChatMarkdown>{part.text}</ChatMarkdown>
        </div>
      ))}
      {!active &&
        parts.map((part, index) =>
          part.type === "tool" && part.actionId ? (
            <ActionConfirmation key={`action-${index}`} actionId={part.actionId} />
          ) : null,
        )}
      {errors.map((part, index) => (
        <ErrorNotice key={`error-${index}`} className="my-1" text={translateAiError(t, part.text)} />
      ))}
      {message.error && errors.length === 0 && <ErrorNotice text={message.error} />}
    </>
  );
};

function copyableText({ role, parts, content }: Message): string {
  return role === "assistant" && parts?.length
    ? partitionMessageParts(parts).answerText
    : content;
}

function listedSources({ sources, parts, searchContext }: Message) {
  return Array.isArray(sources) && collectNoteActivity(parts ?? [], searchContext).length === 0
    ? sources
    : [];
}

// collapsible sources block — clean list, full note titles
const SourcesBlock: FC<{
  sources: { id: string; title: string }[];
  retrieval?: Message["retrieval"];
}> = ({ sources, retrieval }) => {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  if (sources.length === 0) return null;
  const count = sources.length;
  const relevance = (id: string) =>
    retrieval?.usedFiles.some((file) => file.id === id)
      ? { label: t("high"), color: "font-medium text-text-secondary" }
      : retrieval?.semanticHits.some((file) => file.id === id)
        ? { label: t("medium"), color: "text-text-tertiary" }
        : null;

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
            const rel = relevance(s.id);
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

interface MessageBubbleProps {
  message: Message;
  isStreaming?: boolean;
}

const FullMessageBubbleComponent: FC<MessageBubbleProps> = ({ message: m, isStreaming = false }) => {
  const { t } = useI18n();
  const content = copyableText(m);
  const copyButton = content.trim() && (
    <span className={showOnHover}>
      <CopyMessageButton content={content} />
    </span>
  );

  if (m.role === "user") {
    return (
      <div data-chat-message className="flex justify-end">
        <div className="group/msg min-w-0 max-w-[90%]">
          <div className={`rounded-radius-xl px-3.5 py-2 ${userBubble}`}>
            <ChatMarkdown>{m.content}</ChatMarkdown>
          </div>
          <div className="mt-0.5 flex items-center justify-end gap-1.5 text-xs text-text-tertiary">
            {copyButton}
            <MessageTime timestamp={m.timestamp} />
          </div>
        </div>
      </div>
    );
  }

  const sources = listedSources(m);
  const sourceCount = sources.length || collectNoteActivity(m.parts ?? [], m.searchContext).length;

  return (
    <div data-chat-message className="group/msg space-y-2.5">
      {sourceCount > 0 && !isStreaming && (
        <p className="flex items-center gap-1.5 text-xs text-text-secondary">
          <SparklesIcon className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
          {t("Answered from {count} of your sources", { count: sourceCount })}
        </p>
      )}
      <AssistantBody message={m} active={isStreaming} />
      <SourcesBlock sources={sources} retrieval={m.retrieval} />
      <div className="flex items-center gap-1.5 text-xs text-text-tertiary">
        <MessageTime timestamp={m.timestamp} />
        {copyButton}
      </div>
    </div>
  );
};

// memo stays: messages render from a .map that changes on every streamed token
export const FullMessageBubble = memo(FullMessageBubbleComponent);

// compact message bubble (sidebar variant)
const CompactMessageBubbleComponent: FC<MessageBubbleProps> = ({ message: m, isStreaming = false }) => {
  const content = copyableText(m);
  const side = m.role === "user" ? "justify-end" : "justify-start";

  return (
    <div data-chat-message className={`flex ${side}`}>
      <div className="group/msg min-w-0 max-w-[90%] space-y-1.5">
        {m.role === "assistant" ? (
          <AssistantBody message={m} active={isStreaming} compact />
        ) : (
          <div className={`rounded-radius-lg px-2.5 py-[5px] ${userBubble}`}>
            <ChatMarkdown>{m.content}</ChatMarkdown>
          </div>
        )}
        {content.trim() && (
          <div className={`flex ${showOnHover} ${side}`}>
            <CopyMessageButton content={content} />
          </div>
        )}
        {m.role === "assistant" && (
          <SourcesBlock sources={listedSources(m)} retrieval={m.retrieval} />
        )}
      </div>
    </div>
  );
};

export const CompactMessageBubble = memo(CompactMessageBubbleComponent);
