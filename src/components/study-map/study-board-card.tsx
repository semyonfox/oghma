"use client";

import { memo, useEffect, useRef, useState } from "react";
import { useSignedUrl } from "@/components/editor/use-signed-url";
import { pdfPageImage, rememberedPdfPage } from "./pdf-page-image";
import { CARD_WIDTH, type FlowItem } from "@/lib/study-map/flow";
import type { StudyMaterial } from "@/lib/study-map/types";
import useI18n from "@/lib/notes/hooks/use-i18n";
import { dateLocale } from "@/lib/i18n/date-locale";

export type PreviewKind = "image" | "pdf";
const MAX_SVG_PREVIEW_BYTES = 5 * 1024 * 1024;

export function previewKind(material: StudyMaterial): PreviewKind | null {
  if (!material.isFile) return null;
  if (material.mimeType?.startsWith("image/")) return "image";
  if (material.mimeType === "application/pdf") return "pdf";
  if (!material.mimeType && /\.pdf$/i.test(material.title)) return "pdf";
  if (
    !material.mimeType &&
    /\.(png|jpe?g|webp|gif|avif|svg)$/i.test(material.title)
  ) {
    return "image";
  }
  return null;
}

// currentHash follows the extracted text, so a re-imported file with new
// figures but the same text also needs the bytes hash to look new
function pdfVersion(material: StudyMaterial): string {
  return `${material.contentHash ?? ""}:${material.currentHash}`;
}

function PdfPreview({
  material,
  pageNumber = 1,
}: {
  material: StudyMaterial;
  pageNumber?: number;
}) {
  const { noteId, title } = material;
  const version = pdfVersion(material);
  const [src, setSrc] = useState(
    () => rememberedPdfPage(noteId, version, pageNumber) ?? "",
  );
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    void pdfPageImage(noteId, version, pageNumber).then(
      (url) => {
        if (!cancelled) setSrc(url);
      },
      () => {
        if (!cancelled) setFailed(true);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [noteId, version, pageNumber]);

  if (failed) {
    return (
      <p className="px-3 text-center text-xs text-text-tertiary">
        Preview unavailable. Open the original to read it.
      </p>
    );
  }
  if (!src) return <p className="text-xs text-text-tertiary">Loading PDF...</p>;
  return (
    <img
      src={src}
      alt={`Page ${pageNumber} of ${title || "attached PDF"}`}
      className="h-full w-full object-contain"
      decoding="async"
      draggable={false}
    />
  );
}

function SvgPreview({ url, title }: { url: string; title: string }) {
  const [imageUrl, setImageUrl] = useState("");
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    let mounted = true;
    let objectUrl = "";
    const load = async () => {
      const run = async () => {
        // the proxy downloads SVGs as octet-stream; keep their content inside an image element
        const response = await fetch(url, { signal: controller.signal });
        if (!mounted) return;
        if (!response.ok || !response.body)
          throw new Error("SVG preview unavailable");
        if (
          Number(response.headers.get("Content-Length")) > MAX_SVG_PREVIEW_BYTES
        ) {
          controller.abort();
          throw new Error("SVG preview is too large");
        }
        const reader = response.body.getReader();
        const chunks: BlobPart[] = [];
        let size = 0;
        const attempt = async () => {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > MAX_SVG_PREVIEW_BYTES) {
              controller.abort();
              await reader.cancel();
              throw new Error("SVG preview is too large");
            }
            chunks.push(new Uint8Array(value));
          }
        };
        await attempt().finally(() => {
          reader.releaseLock();
        });
        if (!mounted) return;
        if (size === 0) throw new Error("SVG preview is empty");
        objectUrl = URL.createObjectURL(
          new Blob(chunks, { type: "image/svg+xml" }),
        );
        setImageUrl(objectUrl);
      };
      await run().catch(() => {
        controller.abort();
        if (mounted) setFailed(true);
      });
    };
    void load();
    return () => {
      mounted = false;
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [url]);

  if (failed) {
    return (
      <p className="px-3 text-center text-xs text-text-tertiary">
        Preview unavailable. Open the original to read it.
      </p>
    );
  }
  if (!imageUrl)
    return <p className="text-xs text-text-tertiary">Loading preview...</p>;
  return (
    <img
      src={imageUrl}
      alt={`Preview of ${title || "attached image"}`}
      className="h-full w-full object-contain"
      decoding="async"
      onError={() => setFailed(true)}
      draggable={false}
    />
  );
}

export function FilePreview({
  material,
  kind,
  pageNumber,
}: {
  material: StudyMaterial;
  kind: PreviewKind;
  pageNumber?: number;
}) {
  if (kind === "pdf") {
    // keyed so the reader never shows the previous file's page under a new title
    return (
      <PdfPreview
        key={`${material.noteId}:${pdfVersion(material)}:${pageNumber ?? 1}`}
        material={material}
        pageNumber={pageNumber}
      />
    );
  }
  return <ImagePreview material={material} />;
}

function ImagePreview({ material }: { material: StudyMaterial }) {
  const { url, loading, error } = useSignedUrl(undefined, material.noteId);
  const [imageFailed, setImageFailed] = useState(false);

  if (loading) {
    return <p className="text-xs text-text-tertiary">Loading preview...</p>;
  }
  if (error || !url || imageFailed) {
    return (
      <p className="px-3 text-center text-xs text-text-tertiary">
        Preview unavailable. Open the original to read it.
      </p>
    );
  }
  if (
    material.mimeType === "image/svg+xml" ||
    (!material.mimeType && /\.svg$/i.test(material.title))
  ) {
    return <SvgPreview key={url} url={url} title={material.title} />;
  }
  return (
    <img
      src={url}
      alt={`Preview of ${material.title || "attached image"}`}
      className="h-full w-full object-contain"
      loading="lazy"
      decoding="async"
      onError={() => setImageFailed(true)}
      draggable={false}
    />
  );
}

const DOCUMENT_LABELS: Record<StudyMaterial["kind"], string> = {
  notes: "Notes",
  slides: "Slides",
  syllabus: "Syllabus",
  past_paper: "Past paper",
  worked_example: "Worked example",
  reading: "Reading",
  other: "Material",
};

/** card excerpts show prose, not Markdown syntax */
export function readableExcerpt(text: string): string {
  return text
    .replace(/```[\s\S]*?(```|$)/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(
      /\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g,
      (_match, target: string, label?: string) => label ?? target,
    )
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, "")
    .replace(/\[Page \d+\]/gi, " ")
    .replace(/[*_`~]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function weekLabel(item: FlowItem): string {
  if (item.week === null) return "No week";
  return `Week ${item.week}`;
}

export function cardLabel(item: FlowItem): string {
  if (item.assignment)
    return item.assignment.assignment_type === "quiz" ? "Quiz" : "Assignment";
  const material = item.material;
  if (!material) return "Material";
  if (item.kind === "pdf") {
    const base =
      material.kind === "notes" || material.kind === "other"
        ? "PDF"
        : `${DOCUMENT_LABELS[material.kind]} · PDF`;
    return item.textVersionId ? `${base} + Note` : base;
  }
  if (item.kind === "image") return "Image";
  if (item.kind === "file") return "File";
  if (!material.imported) return "Your note";
  return DOCUMENT_LABELS[material.kind];
}

function reviewNeeded(item: FlowItem): boolean {
  const material = item.material;
  if (!material) return false;
  return (
    material.status === "stale" ||
    material.status === "failed" ||
    item.tags.some((tag) => tag.suggested)
  );
}

export interface StudyFlowCardProps {
  item: FlowItem;
  compact: boolean;
  pinned: boolean;
}

/** a fixed-size reference to a library note or assignment; the board never stores its content */
// memo stays: cards render from a .map that changes on every drag and pan frame
export const StudyFlowCard = memo(function StudyFlowCard({
  item,
  compact,
  pinned,
}: StudyFlowCardProps) {
  const { activeLocale } = useI18n();
  const cardRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const preview = item.material ? previewKind(item.material) : null;
  const assignment = item.assignment;
  const review = reviewNeeded(item);

  useEffect(() => {
    const card = cardRef.current;
    if (!card || !preview) return;
    if (typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    // offscreen previews unmount so a large map does not keep every PDF page rendered
    const observer = new IntersectionObserver(([entry]) => {
      if (entry) setVisible(entry.isIntersecting);
    });
    observer.observe(card);
    return () => observer.disconnect();
  }, [preview]);

  const meta = assignment?.due_at
    ? `${cardLabel(item)} · Due ${new Date(assignment.due_at).toLocaleDateString(dateLocale(activeLocale), { day: "numeric", month: "short" })}`
    : cardLabel(item);
  const reviewDot = review && (
    <span
      className="h-1.5 w-1.5 shrink-0 rounded-full bg-warning-500"
      title="Topics to review"
      aria-label="Topics to review"
    />
  );
  const copies = item.copies?.length ? (
    <span className="ml-auto shrink-0 rounded-full border border-[var(--study-glass-edge)] px-1.5 text-[10px] text-text-secondary">
      {item.copies.length + 1} copies
    </span>
  ) : null;
  // a page only shows up close, and only when the file has one. everything else stays glass
  if (preview && item.material && !compact) {
    return (
      <div
        ref={cardRef}
        className="study-card-page relative h-full w-full overflow-hidden rounded-radius-xl font-sans"
        style={{ width: CARD_WIDTH }}
      >
        <div className="flex h-full items-start justify-center overflow-hidden bg-neutral-50">
          {visible ? (
            <FilePreview
              key={`${item.material.noteId}:${item.material.currentHash}`}
              material={item.material}
              kind={preview}
            />
          ) : (
            <span className="pt-6 text-xs text-neutral-500">Preview</span>
          )}
        </div>
        <div className="study-glass study-glass-caption absolute inset-x-1.5 bottom-1.5 rounded-radius-lg px-2.5 py-1.5 text-text">
          <p className="flex min-w-0 items-center gap-1.5 text-[11px] text-text-secondary">
            <span className="truncate">{meta}</span>
            {pinned && <span className="sr-only">, pinned</span>}
            {reviewDot}
            {copies}
          </p>
          <h3 className="truncate text-sm font-semibold leading-snug">
            {item.title || "Untitled"}
          </h3>
        </div>
      </div>
    );
  }
  return (
    <div
      ref={cardRef}
      className="study-glass flex h-full w-full flex-col overflow-hidden rounded-radius-xl px-3.5 pb-3 pt-2.5 font-sans text-text"
      style={{ width: CARD_WIDTH }}
    >
      <p
        className={`flex min-w-0 items-center gap-1.5 text-[11px] ${assignment ? "text-accent" : "text-text-tertiary"}`}
      >
        <span className="truncate">{meta}</span>
        {pinned && <span className="sr-only">, pinned</span>}
        {reviewDot}
        {copies}
      </p>
      <h3
        className={`mt-0.5 break-words font-semibold leading-snug ${compact ? "line-clamp-3 text-xl" : "line-clamp-2 text-sm"}`}
      >
        {item.title || "Untitled"}
      </h3>
      {!compact && (
        <p className="mt-1 line-clamp-3 break-words text-xs leading-relaxed text-text-secondary">
          {assignment
            ? readableExcerpt(
                assignment.description?.replace(/<[^>]+>/g, " ") ?? "",
              ) || "No brief has been imported."
            : readableExcerpt(
                (item.material?.excerpt ?? "").replace(/^\s*#\s+[^\n]*\n+/, ""),
              ) || "No preview"}
        </p>
      )}
    </div>
  );
});
