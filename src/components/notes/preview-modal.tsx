"use client";

// preview modal - shows note preview on hover/click
// ported from Notea (MIT License) - MUI Popover replaced with Tailwind floating panel
import SheetHandle from "@/components/navigation/sheet-handle";
import useSwipeDismiss from "@/components/navigation/use-swipe-dismiss";

import { FC, useEffect, useState } from "react";
import usePortalStore from "@/lib/notes/state/portal";
import Link from "next/link";
import useI18n from "@/lib/notes/hooks/use-i18n";
import { removeMarkdown } from "@/lib/notes/utils/markdown";

interface ReadyPreview {
  id: string;
  status: "ready";
  title: string;
  excerpt: string;
}

type PreviewNote = ReadyPreview | { id: string; status: "error" };

function parsePreview(id: string, value: unknown): ReadyPreview | null {
  if (!value || typeof value !== "object") return null;
  const { title, content } = value as { title?: unknown; content?: unknown };
  return {
    id,
    status: "ready",
    title: typeof title === "string" ? title : "",
    excerpt: typeof content === "string" ? removeMarkdown(content).slice(0, 200) : "",
  };
}

const PreviewModal: FC = () => {
  const { t } = useI18n();
  const { preview } = usePortalStore();
  const { ref: attachSwipe, style: swipeStyle } = useSwipeDismiss({ open: preview.visible, onClose: () => preview.close() });
  const previewId = preview.data?.id;
  const [previewNote, setPreviewNote] = useState<PreviewNote | null>(null);

  // the panel stays mounted, so repeated hovers over one link reuse the
  // last read; a different link aborts the older request
  useEffect(() => {
    if (!previewId || previewNote?.id === previewId) return;
    const controller = new AbortController();
    fetch(`/api/notes/${encodeURIComponent(previewId)}?fields=title,content`, {
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("preview failed");
        const body: unknown = await response.json();
        if (controller.signal.aborted) return;
        const parsed = parsePreview(previewId, body);
        setPreviewNote(parsed ?? { id: previewId, status: "error" });
      })
      .catch(() => {
        if (!controller.signal.aborted) setPreviewNote({ id: previewId, status: "error" });
      });
    return () => controller.abort();
  }, [previewId, previewNote?.id]);

  if (!preview.visible || !previewId || !preview.anchor) {
    return null;
  }

  const current = previewNote?.id === previewId ? previewNote : null;
  const title = current?.status === "ready" ? (current.title || t("Untitled")) : t("Loading...");
  const content = current?.status === "ready" ? current.excerpt : "";

  // position relative to anchor element
  const rect = preview.anchor.getBoundingClientRect();
  const top = rect.bottom + 4;
  const left = Math.min(rect.left, window.innerWidth - 320);

  return (
    <div
      ref={attachSwipe}
      className="fixed z-50 w-72 max-h-48 bg-surface-overlay rounded-radius-lg shadow-float ring-1 ring-border overflow-hidden"
      style={{ top, left, ...swipeStyle }}
      onMouseEnter={() => preview.cancelClose()}
      onMouseLeave={() => preview.close()}
    >
      <SheetHandle />
      {current?.status === "error" ? (
        <div className="p-3">
          <p role="alert" className="text-sm text-error-700 dark:text-error-300">
            {t("Couldn't load this source.")}
          </p>
          <button
            type="button"
            onClick={() => setPreviewNote(null)}
            className="mt-2 min-h-11 rounded-radius-md px-1 text-sm font-semibold text-accent hover:bg-subtle"
          >
            {t("Try again")}
          </button>
        </div>
      ) : (
        <Link
          href={`/notes/${previewId}`}
          className="block p-3 hover:bg-subtle transition-colors"
          onClick={() => preview.close()}
        >
          <h4 className="font-serif text-sm font-medium tracking-tight text-text truncate mb-1">
            {title}
          </h4>
          {content && (
            <p className="text-xs text-text-tertiary line-clamp-3">{content}</p>
          )}
        </Link>
      )}
    </div>
  );
};

export default PreviewModal;
