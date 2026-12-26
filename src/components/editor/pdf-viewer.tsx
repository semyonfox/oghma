"use client";

import { FC, useState, useRef, useEffect, useLayoutEffect, useMemo, useId } from "react";
import { useRouter } from "next/navigation";
import { FileSpec } from "@/lib/notes/state/layout";
import useLayoutStore from "@/lib/notes/state/layout";
import useNoteTreeStore from "@/lib/notes/state/tree";
import useMediaQuery from "@/lib/hooks/use-media-query";
import { Document, Page, pdfjs } from "react-pdf";
import {
  MagnifyingGlassMinusIcon,
  MagnifyingGlassPlusIcon,
  ArrowsPointingOutIcon,
  ArrowPathIcon,
  ExclamationTriangleIcon,
} from "@heroicons/react/24/outline";
import { usePdfCache } from "./use-pdf-cache";
import type { ImportProblem } from "@/lib/ingestion/import-problem";
import useI18n from "@/lib/notes/hooks/use-i18n";

import "react-pdf/dist/Page/TextLayer.css";
import "react-pdf/dist/Page/AnnotationLayer.css";

if (typeof window !== "undefined") {
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.js";
}

interface PDFViewerProps {
  file: FileSpec;
  pane: "A" | "B";
  /** the bytes of a file that is not a note, so nothing is looked up or cached */
  data?: Uint8Array<ArrayBuffer>;
}

// Fallback dimensions until the first PDF page loads, in PDF points.
const A4_WIDTH_POINTS = 595.28;
const A4_ASPECT_RATIO = Math.SQRT2;
const PAGE_OVERSCAN = "100% 0px";
const MAX_PDF_DEVICE_PIXEL_RATIO = 2;

// where each PDF was left, so closing the side panel or switching notes doesn't
// send the reader back to page one. lasts until the tab reloads
interface ReadingPosition { page: number; offset: number }
const readingPositions = new Map<string, ReadingPosition>();

function restorePosition(saved: ReadingPosition | undefined, scrollRoot: HTMLElement, pageList: HTMLElement): boolean {
  const slot = saved && pageList.querySelector(`[data-pdf-page-number="${saved.page}"]`);
  if (!slot) return false;
  const box = slot.getBoundingClientRect();
  const top = box.top - scrollRoot.getBoundingClientRect().top + saved.offset * box.height;
  if (Math.abs(top) >= 1) scrollRoot.scrollBy({ top, behavior: "instant" });
  return true;
}

const EXTRACTION_PROBLEMS = ["unreadable", "too_large", "no_text"] as const satisfies ImportProblem[];

interface PdfExtractionState {
  problem: ImportProblem | null;
  status: "none" | "pending" | "processing" | "done" | "failed";
  extractedNote: { id: string; title: string } | null;
}

function parsePdfExtraction(value: unknown): PdfExtractionState | null {
  if (!value || typeof value !== "object") return null;
  const status = "status" in value ? value.status : null;
  if (
    status !== "none" &&
    status !== "pending" &&
    status !== "processing" &&
    status !== "done" &&
    status !== "failed"
  ) return null;
  const extracted = "extractedNote" in value ? value.extractedNote : null;
  const extractedNote =
    extracted &&
    typeof extracted === "object" &&
    "id" in extracted &&
    "title" in extracted &&
    typeof extracted.id === "string" &&
    typeof extracted.title === "string"
      ? { id: extracted.id, title: extracted.title }
      : null;
  const reported = "problem" in value ? value.problem : null;
  const problem = EXTRACTION_PROBLEMS.find((known) => known === reported) ?? null;
  return { status, extractedNote, problem };
}

// a 4xx other than a timeout or rate limit means there is nothing to poll;
// anything else throws so the caller retries
async function readExtraction(
  noteId: string,
  signal: AbortSignal,
): Promise<{ gone: true } | { gone: false; extraction: PdfExtractionState | null }> {
  const response = await fetch(
    `/api/ingestion-status?noteId=${encodeURIComponent(noteId)}`,
    { cache: "no-store", signal },
  );
  if (!response.ok) {
    if (
      response.status >= 400 &&
      response.status < 500 &&
      response.status !== 408 &&
      response.status !== 429
    ) {
      return { gone: true };
    }
    throw new Error(`Extraction status: ${response.status}`);
  }
  const payload: unknown = await response.json();
  return { gone: false, extraction: parsePdfExtraction(payload) };
}

interface LazyPdfPageProps {
  pageNumber: number;
  pageWidth: number;
  referenceSize: { width: number; height: number } | null;
  onFirstPageLoad: (size: { width: number; height: number }) => void;
  scrollRoot: HTMLDivElement | null;
  devicePixelRatio: number;
  onRenderError: (error: Error) => void;
}

const LazyPdfPage: FC<LazyPdfPageProps> = ({
  pageNumber,
  pageWidth,
  referenceSize,
  onFirstPageLoad,
  scrollRoot,
  devicePixelRatio,
  onRenderError,
}) => {
  const slotRef = useRef<HTMLDivElement>(null);
  const [isNearViewport, setIsNearViewport] = useState(
    pageNumber <= 2 || !("IntersectionObserver" in window),
  );
  const [originalSize, setOriginalSize] = useState<{
    width: number;
    height: number;
  } | null>(null);

  useEffect(() => {
    const slot = slotRef.current;
    if (!slot) return;

    if (!("IntersectionObserver" in window)) return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry) setIsNearViewport(entry.isIntersecting);
      },
      { root: scrollRoot, rootMargin: PAGE_OVERSCAN },
    );
    observer.observe(slot);
    return () => observer.disconnect();
  }, [scrollRoot]);

  const size = originalSize ?? referenceSize;
  const aspectRatio = size ? size.height / size.width : A4_ASPECT_RATIO;

  return (
    <div
      ref={slotRef}
      data-pdf-page-number={pageNumber}
      className="flex justify-center"
      style={{ width: pageWidth, minHeight: pageWidth * aspectRatio }}
    >
      {isNearViewport ? (
        <Page
          pageNumber={pageNumber}
          width={pageWidth}
          devicePixelRatio={devicePixelRatio}
          renderTextLayer
          renderAnnotationLayer
          onLoadSuccess={(page) => {
            if (page.originalWidth > 0 && page.originalHeight > 0) {
              const size = { width: page.originalWidth, height: page.originalHeight };
              setOriginalSize(size);
              if (pageNumber === 1) onFirstPageLoad(size);
            }
          }}
          onRenderError={onRenderError}
        />
      ) : null}
    </div>
  );
};

const PDFViewer: FC<PDFViewerProps> = ({ file, pane, data }) => {
  const { t } = useI18n();
  const router = useRouter();
  const isDesktop = useMediaQuery("(min-width: 1024px)");
  const setPaneA = useLayoutStore((state) => state.setPaneA);
  const setPaneB = useLayoutStore((state) => state.setPaneB);
  const [extraction, setExtraction] = useState<PdfExtractionState | null>(null);
  const previousExtractionStatus = useRef<PdfExtractionState["status"] | null>(null);
  const [numPages, setNumPages] = useState<number | null>(null);
  const [pageList, setPageList] = useState<HTMLDivElement | null>(null);
  const pageCountId = useId();
  // its own copy, because one PDF can be open as the main file and as a tab
  const position = useRef(readingPositions.get(file.fileId));
  const [linkedPage] = useState(() => {
    if (pane !== "A" || window.location.pathname !== `/notes/${file.fileId}`) return null;
    const value = new URLSearchParams(window.location.search).get("page");
    return value && /^[1-9]\d*$/.test(value) ? Number(value) : null;
  });
  const jumpPosition = useRef<number | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [scale, setScale] = useState(1);
  const [fitMode, setFitMode] = useState(true);
  const [containerWidth, setContainerWidth] = useState<number | null>(null);
  // state rather than a ref so the page observers get the real scroll root
  const [scrollRoot, setScrollRoot] = useState<HTMLDivElement | null>(null);
  const [referenceSize, setReferenceSize] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const hasPageSize = referenceSize !== null;
  const handleFirstPageLoad = (size: { width: number; height: number }) => {
    setReferenceSize((current) =>
      current?.width === size.width && current.height === size.height ? current : size,
    );
  };
  const {
    data: cachedData,
    loading,
    error: urlError,
  } = usePdfCache(data ? undefined : file.sourcePath, data ? undefined : file.fileId);
  const pdfData = data ?? cachedData;
  const pdfSource = useMemo(() => pdfData ? { data: pdfData } : null, [pdfData]);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    previousExtractionStatus.current = null;
    setExtraction(null);

    const poll = async () => {
      const result = await readExtraction(file.fileId, controller.signal).catch(
        () => null,
      );
      if (!result) {
        if (!controller.signal.aborted) timer = setTimeout(poll, 4000);
        return;
      }
      if (result.gone) {
        if (!controller.signal.aborted) setExtraction(null);
        return;
      }
      const next = result.extraction;
      if (!next || controller.signal.aborted) return;

      if (
        next.status === "done" &&
        next.extractedNote &&
        previousExtractionStatus.current !== null &&
        previousExtractionStatus.current !== "done"
      ) {
        void useNoteTreeStore.getState().refreshTree().catch(() => {});
      }
      previousExtractionStatus.current = next.status;
      setExtraction(next);

      if (next.status === "pending" || next.status === "processing") {
        timer = setTimeout(poll, 4000);
      }
    };

    if (file.fileId && !data) void poll();
    return () => {
      controller.abort();
      if (timer) clearTimeout(timer);
    };
  }, [file.fileId, data]);

  const openExtractedNote = () => {
    if (!extraction?.extractedNote) return;
    const extractedFile: FileSpec = {
      fileId: extraction.extractedNote.id,
      fileType: "note",
      title: extraction.extractedNote.title,
    };
    if (isDesktop === true) {
      if (pane === "A") {
        setPaneB(extractedFile);
        return;
      }
      setPaneA(extractedFile);
      setPaneB(file);
      router.push(`/notes/${extractedFile.fileId}`);
    } else {
      router.push(`/notes/${extractedFile.fileId}`);
    }
  };

  useEffect(() => {
    if (!scrollRoot) return;
    const slots = pageList?.querySelectorAll<HTMLElement>("[data-pdf-page-number]");
    const updatePage = () => {
      if (!slots?.length || scrollRoot.scrollTop === jumpPosition.current) return;
      jumpPosition.current = null;
      if (scrollRoot.scrollTop <= 1) {
        setCurrentPage(1);
        return;
      }
      if (scrollRoot.scrollTop + scrollRoot.clientHeight >= scrollRoot.scrollHeight - 1) {
        setCurrentPage(slots.length);
        return;
      }
      const middle = scrollRoot.getBoundingClientRect().top + scrollRoot.clientHeight / 2;
      let first = 0;
      let last = slots.length - 1;
      while (first < last) {
        const mid = Math.floor((first + last) / 2);
        if (slots[mid].getBoundingClientRect().bottom < middle) first = mid + 1;
        else last = mid;
      }
      setCurrentPage(first + 1);
    };
    updatePage();
    let restored = !position.current;
    const savePosition = () => {
      if (!restored || !slots?.length) return;
      const top = scrollRoot.getBoundingClientRect().top;
      for (const [index, slot] of slots.entries()) {
        const box = slot.getBoundingClientRect();
        if (box.bottom <= top) continue;
        position.current = {
          page: index + 1,
          offset: box.height ? (top - box.top) / box.height : 0,
        };
        readingPositions.set(file.fileId, position.current);
        return;
      }
    };
    // page heights are a guess until the first page has loaded
    if (hasPageSize && pageList && restorePosition(position.current, scrollRoot, pageList)) {
      restored = true;
      updatePage();
    }
    scrollRoot.addEventListener("scroll", updatePage, { passive: true });
    scrollRoot.addEventListener("scroll", savePosition, { passive: true });
    const observer = new ResizeObserver((entries) => {
      const width = entries.find(entry => entry.target === scrollRoot)?.contentRect.width;
      if (width) setContainerWidth(width);
      jumpPosition.current = null;
      updatePage();
    });
    observer.observe(scrollRoot);
    if (pageList) observer.observe(pageList);
    return () => {
      observer.disconnect();
      scrollRoot.removeEventListener("scroll", updatePage);
      scrollRoot.removeEventListener("scroll", savePosition);
    };
  }, [file.fileId, hasPageSize, scrollRoot, pageList, numPages]);

  const referenceWidth = referenceSize?.width ?? A4_WIDTH_POINTS;
  const fitScale = containerWidth ? containerWidth / referenceWidth : 1;
  // Keep lazy slots and rendered pages equally wide so loading pages cannot
  // change the document's horizontal extent or recenter the visible page.
  const pageWidth = fitMode
    ? containerWidth ?? referenceWidth
    : referenceWidth * scale;

  // every page changes height with the width, so keep the same slide in view.
  // scrolling before page one has loaded would unmount it and lose the page size
  useLayoutEffect(() => {
    if (hasPageSize && scrollRoot && pageList) restorePosition(position.current, scrollRoot, pageList);
  }, [file.fileId, hasPageSize, pageList, pageWidth, scrollRoot]);

  const onDocumentLoadSuccess = ({ numPages }: { numPages: number }) => {
    if (linkedPage !== null && linkedPage <= numPages) {
      position.current = { page: linkedPage, offset: 0 };
    }
    setNumPages(numPages);
  };

  const handlePageRenderError = (error: Error) => {
    const msg = error.message || "";
    if (
      !msg.includes("Worker task was terminated") &&
      !msg.includes("GlobalImageCache") &&
      !msg.includes("getOperatorList")
    ) {
      console.error("PDF rendering error:", error);
    }
  };

  const handleZoomIn = () => {
    setScale((current) =>
      Math.min((fitMode ? fitScale : current) + 0.2, 3),
    );
    setFitMode(false);
  };

  const handleZoomOut = () => {
    setScale((current) =>
      Math.max((fitMode ? fitScale : current) - 0.2, 0.5),
    );
    setFitMode(false);
  };

  // toggle fit: if already fitting, lock to current fit scale for manual zoom
  const handleFitToggle = () => {
    setFitMode((was) => {
      if (was) setScale(fitScale);
      return !was;
    });
  };

  const displayScale = fitMode ? fitScale : scale;
  const devicePixelRatio = Math.min(
    window.devicePixelRatio || 1,
    MAX_PDF_DEVICE_PIXEL_RATIO,
  );

  return (
    <div className="h-full min-h-0 w-full min-w-0 overflow-hidden flex flex-col bg-surface">
      <div className="flex flex-shrink-0 items-center justify-between border-b border-border-subtle bg-background px-2 py-1 md:px-4 md:py-2">
        <div className="text-xs text-text-tertiary">
          {numPages ? (
            <label className="inline-flex items-center gap-1">
              <select
                aria-label={t("pdf_viewer.jump_to_page")}
                aria-describedby={pageCountId}
                className="min-h-10 rounded bg-surface px-2 text-text md:min-h-7"
                value={currentPage}
                onChange={(event) => {
                  const page = Number(event.target.value);
                  const slot = pageList?.querySelector<HTMLElement>(`[data-pdf-page-number="${page}"]`);
                  if (scrollRoot && slot) {
                    slot.scrollIntoView({ behavior: "instant", block: slot.offsetHeight >= scrollRoot.clientHeight ? "start" : "center" });
                    jumpPosition.current = scrollRoot.scrollTop;
                    setCurrentPage(page);
                  }
                }}
              >
                {Array.from({ length: numPages }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
              </select>
              <span aria-hidden="true">/ {numPages}</span>
              <span id={pageCountId} className="sr-only">{t("pdf_viewer.page_count", { count: numPages })}</span>
            </label>
          ) : t("Loading...")}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleFitToggle}
            title={fitMode ? t("Switch to manual zoom") : t("Fit to pane")}
            aria-label={fitMode ? t("Switch to manual zoom") : t("Fit to pane")}
            className={`flex h-10 w-10 items-center justify-center rounded transition-colors md:h-7 md:w-7 ${
              fitMode
                ? "bg-subtle text-text-secondary"
                : "text-text-tertiary hover:bg-subtle hover:text-text-secondary"
            }`}
          >
            <ArrowsPointingOutIcon className="w-4 h-4" />
          </button>

          <div className="w-px h-4 bg-border mx-0.5" />

          <button
            type="button"
            onClick={handleZoomOut}
            disabled={displayScale <= 0.5}
            title={t("Zoom out")}
            aria-label={t("Zoom out")}
            className="flex h-10 w-10 items-center justify-center rounded transition-colors hover:bg-subtle disabled:opacity-30 md:h-7 md:w-7"
          >
            <MagnifyingGlassMinusIcon className="w-4 h-4" />
          </button>

          <span className="text-xs text-text-tertiary min-w-10 text-center tabular-nums">
            {Math.round(displayScale * 100)}%
          </span>

          <button
            type="button"
            onClick={handleZoomIn}
            disabled={displayScale >= 3}
            title={t("Zoom in")}
            aria-label={t("Zoom in")}
            className="flex h-10 w-10 items-center justify-center rounded transition-colors hover:bg-subtle disabled:opacity-30 md:h-7 md:w-7"
          >
            <MagnifyingGlassPlusIcon className="w-4 h-4" />
          </button>
        </div>
      </div>

      {extraction && extraction.status !== "none" && (
        <div className="border-b border-border-subtle bg-background px-4 py-2 text-xs text-text-secondary" role="status">
          {extraction.status === "pending" || extraction.status === "processing" ? (
            <p>
              {t("Creating an editable note from this PDF. It will appear in a folder with the original PDF.")}
            </p>
          ) : extraction.extractedNote ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p>
                {t("Editable extracted text is ready. Check it against the original PDF.")}
              </p>
              <button
                type="button"
                onClick={openExtractedNote}
                className="rounded-radius-sm font-medium text-accent underline underline-offset-2 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                {isDesktop === true
                  ? t("Open extracted note beside PDF")
                  : t("Open extracted note")}
              </button>
            </div>
          ) : (
            <p>
              {extraction.problem === "unreadable"
                ? t("This PDF is damaged or locked with a password, so its text could not be read. Save an unlocked copy and upload that.")
                : extraction.problem === "too_large"
                ? t("This PDF is too large for its text to be read. The original PDF is still available.")
                : extraction.problem === "no_text"
                ? t("No text was found in this PDF, so search and AI can't use it. The original PDF is still available.")
                : extraction.status === "failed"
                ? t("Text extraction failed. The original PDF is still available.")
                : t("No editable note is available. The original PDF is still available.")}
            </p>
          )}
        </div>
      )}

      <div
        ref={setScrollRoot}
        className="mobile-dock-clearance min-h-0 min-w-0 flex-1 overflow-auto bg-surface p-4"
      >
        {loading ? (
          <div className="flex flex-col items-center gap-3 mt-16">
            <ArrowPathIcon
              className="h-6 w-6 animate-spin text-text-tertiary"
              aria-hidden="true"
            />
            <span className="text-sm text-text-tertiary">
              {t("pdf_viewer.loading")}
            </span>
          </div>
        ) : !pdfSource ? (
          <div className="flex flex-col items-center gap-3 mt-16 text-center px-6">
            <ExclamationTriangleIcon
              className="h-8 w-8 text-error-700 dark:text-error-400"
              aria-hidden="true"
            />
            <p className="text-sm text-error-700 dark:text-error-400">{t("pdf_viewer.error")}</p>
            <p className="text-xs text-text-tertiary">
              {urlError === "http-404"
                ? t("File not found in storage.")
                : urlError === "no-source"
                  ? t("No file path attached to this note.")
                  : t("Could not load the file URL.")}
            </p>
          </div>
        ) : (
          <Document
            suspense={false}
            key={file.fileId}
            file={pdfSource}
            className="mx-auto w-max min-w-full"
            onLoadSuccess={onDocumentLoadSuccess}
            onItemClick={({ pageNumber }) => {
              scrollRoot
                ?.querySelector(`[data-pdf-page-number="${pageNumber}"]`)
                ?.scrollIntoView({ block: "start" });
            }}
            loading={
              <div className="flex flex-col items-center gap-3 mt-16">
                <ArrowPathIcon
                  className="h-6 w-6 animate-spin text-text-tertiary"
                  aria-hidden="true"
                />
                <span className="text-sm text-text-tertiary">
                  {t("pdf_viewer.preparing")}
                </span>
              </div>
            }
            error={
              <div className="text-error-700 dark:text-error-400 mt-16">{t("pdf_viewer.error")}</div>
            }
          >
            <div ref={setPageList} className="flex flex-col items-center gap-4">
              {numPages &&
                Array.from({ length: numPages }, (_, i) => i + 1).map(
                  (pageNum) => (
                    <LazyPdfPage
                      key={pageNum}
                      pageNumber={pageNum}
                      pageWidth={pageWidth}
                      referenceSize={referenceSize}
                      onFirstPageLoad={handleFirstPageLoad}
                      scrollRoot={scrollRoot}
                      devicePixelRatio={devicePixelRatio}
                      onRenderError={handlePageRenderError}
                    />
                  ),
                )}
            </div>
          </Document>
        )}
      </div>
    </div>
  );
};

export default PDFViewer;
