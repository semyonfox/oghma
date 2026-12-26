"use client";

import { FC, useState, useEffect, useId, useRef } from "react";
import { FileSpec } from "@/lib/notes/state/layout";
import {
  MagnifyingGlassMinusIcon,
  MagnifyingGlassPlusIcon,
  ArrowUturnLeftIcon,
} from "@heroicons/react/24/outline";
import { useSignedUrl } from "./use-signed-url";
import useI18n from "@/lib/notes/hooks/use-i18n";

interface ImageViewerProps {
  file: FileSpec;
}

/**
 * Image viewer component with zoom and pan
 * Supports zoom in/out and reset
 */
const zoomIn = (zoom: number) => Math.min(zoom + 0.2, 5);
const zoomOut = (zoom: number) => Math.max(zoom - 0.2, 0.5);
const PAN_STEP = 48;

function panDelta(key: string, step: number): [number, number] | null {
  if (key === "ArrowLeft") return [-step, 0];
  if (key === "ArrowRight") return [step, 0];
  if (key === "ArrowUp") return [0, -step];
  if (key === "ArrowDown") return [0, step];
  return null;
}

const ImageViewer: FC<ImageViewerProps> = ({ file }) => {
  const { t } = useI18n();
  const panHintId = useId();
  const [zoom, setZoom] = useState(1);
  const [panX, setPanX] = useState(0);
  const [panY, setPanY] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [dragStart, setDragStart] = useState({ x: 0, y: 0 });
  const [reloadKey, setReloadKey] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const { url: imageSrc, loading, error } = useSignedUrl(file.sourcePath, file.fileId, reloadKey);

  const handleZoomIn = () => setZoom(zoomIn);
  const handleZoomOut = () => setZoom(zoomOut);

  const handleReset = () => {
    setZoom(1);
    setPanX(0);
    setPanY(0);
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    if (zoom > 1) {
      setIsDragging(true);
      setDragStart({ x: e.clientX - panX, y: e.clientY - panY });
    }
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (isDragging) {
      setPanX(e.clientX - dragStart.x);
      setPanY(e.clientY - dragStart.y);
    }
  };

  const handleMouseUp = () => {
    setIsDragging(false);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (zoom <= 1) return;
    const delta = panDelta(event.key, event.shiftKey ? PAN_STEP * 2 : PAN_STEP);
    if (!delta) return;
    event.preventDefault();
    setPanX((value) => value + delta[0]);
    setPanY((value) => value + delta[1]);
  };

  // React registers wheel listeners as passive, so preventDefault there is
  // ignored and the pane scrolls while it zooms
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      setZoom(e.deltaY < 0 ? zoomIn : zoomOut);
    };
    container.addEventListener("wheel", handleWheel, { passive: false });
    return () => container.removeEventListener("wheel", handleWheel);
  }, []);

  return (
    <div className="h-full flex flex-col bg-surface">
      <div className="flex-shrink-0 px-4 py-3 bg-background border-b border-border-subtle flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="text-xs text-text-tertiary">{file.title}</span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleZoomOut}
            className="p-2 rounded hover:bg-subtle"
            title={t("Zoom out")}
            aria-label={t("Zoom out")}
          >
            <MagnifyingGlassMinusIcon className="w-4 h-4" />
          </button>

          <span className="text-xs text-text-tertiary min-w-12 text-center">
            {Math.round(zoom * 100)}%
          </span>

          <button
            type="button"
            onClick={handleZoomIn}
            className="p-2 rounded hover:bg-subtle"
            title={t("Zoom in")}
            aria-label={t("Zoom in")}
          >
            <MagnifyingGlassPlusIcon className="w-4 h-4" />
          </button>

          <div className="w-px h-4 bg-border mx-1" />
          <button
            type="button"
            onClick={handleReset}
            className="p-2 rounded hover:bg-subtle"
            title={t("image_viewer.reset_zoom")}
            aria-label={t("image_viewer.reset_zoom")}
          >
            <ArrowUturnLeftIcon className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div
        ref={containerRef}
        tabIndex={zoom > 1 ? 0 : -1}
        role="group"
        aria-label={file.title}
        aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown"
        aria-describedby={zoom > 1 ? panHintId : undefined}
        className="flex-1 overflow-auto bg-surface flex items-center justify-center cursor-grab active:cursor-grabbing focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
        onKeyDown={handleKeyDown}
      >
        {zoom > 1 && (
          <p id={panHintId} className="sr-only">{t("Move the image with the arrow keys.")}</p>
        )}
        <div
          style={{
            transform: `translate(${panX}px, ${panY}px) scale(${zoom})`,
            transformOrigin: "center",
            transition: isDragging ? "none" : "transform 0.2s ease-out",
          }}
        >
          {imageSrc ? (
            <img
              src={imageSrc}
              alt={file.title}
              className="max-w-2xl max-h-96 select-none"
              onDragStart={(e) => e.preventDefault()}
            />
          ) : loading ? (
            <p role="status" className="text-sm text-text-tertiary">{t("image_viewer.loading")}</p>
          ) : (
            <div role="alert" className="flex flex-col items-center gap-2 text-sm text-text-tertiary">
              <p>{t("image_viewer.unavailable")}</p>
              {error && (
                <button
                  type="button"
                  onClick={() => setReloadKey((value) => value + 1)}
                  className="min-h-11 rounded-radius-md px-3 font-semibold text-accent hover:bg-subtle"
                >
                  {t("Try again")}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default ImageViewer;
