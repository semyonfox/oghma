"use client";

import { useState, useEffect, useId, useRef } from "react";
import { FileSpec } from "@/lib/notes/state/layout";
import { ArrowUturnLeftIcon } from "@heroicons/react/24/outline";
import { useSignedUrl } from "./use-signed-url";
import { MediaFrame, MediaUnavailable, ToolButton, ZoomButtons } from "./viewer-parts";
import useI18n from "@/lib/notes/hooks/use-i18n";

const zoomIn = (zoom: number) => Math.min(zoom + 0.2, 5);
const zoomOut = (zoom: number) => Math.max(zoom - 0.2, 0.5);
const PAN_STEP = 48;
const PAN_KEYS = new Map([
  ["ArrowLeft", [-1, 0]],
  ["ArrowRight", [1, 0]],
  ["ArrowUp", [0, -1]],
  ["ArrowDown", [0, 1]],
]);

/** an image that zooms with the buttons or the wheel, and pans by dragging or the arrow keys */
export default function ImageViewer({ file }: { file: FileSpec }) {
  const { t } = useI18n();
  const panHintId = useId();
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  // where the pointer went down, less the pan at that moment
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const { url: imageSrc, loading, error } = useSignedUrl(file.sourcePath, file.fileId, reloadKey);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const direction = PAN_KEYS.get(event.key);
    if (zoom <= 1 || !direction) return;
    event.preventDefault();
    const step = event.shiftKey ? PAN_STEP * 2 : PAN_STEP;
    setPan(({ x, y }) => ({ x: x + direction[0] * step, y: y + direction[1] * step }));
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
    <MediaFrame
      title={file.title}
      tools={
        <div className="flex items-center gap-2">
          <ZoomButtons
            zoom={zoom}
            onZoomOut={() => setZoom(zoomOut)}
            onZoomIn={() => setZoom(zoomIn)}
            className="p-2 rounded hover:bg-subtle"
            percentClassName="min-w-12"
          />
          <div className="w-px h-4 bg-border mx-1" />
          <ToolButton
            label={t("image_viewer.reset_zoom")}
            icon={ArrowUturnLeftIcon}
            onClick={() => {
              setZoom(1);
              setPan({ x: 0, y: 0 });
            }}
            className="p-2 rounded hover:bg-subtle"
          />
        </div>
      }
    >
      <div
        ref={containerRef}
        tabIndex={zoom > 1 ? 0 : -1}
        role="group"
        aria-label={file.title}
        aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown"
        aria-describedby={zoom > 1 ? panHintId : undefined}
        className="flex-1 overflow-auto bg-surface flex items-center justify-center cursor-grab active:cursor-grabbing focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
        onMouseDown={(e) => {
          if (zoom > 1) setDragStart({ x: e.clientX - pan.x, y: e.clientY - pan.y });
        }}
        onMouseMove={(e) => {
          if (dragStart) setPan({ x: e.clientX - dragStart.x, y: e.clientY - dragStart.y });
        }}
        onMouseUp={() => setDragStart(null)}
        onMouseLeave={() => setDragStart(null)}
        onKeyDown={handleKeyDown}
      >
        {zoom > 1 && (
          <p id={panHintId} className="sr-only">{t("Move the image with the arrow keys.")}</p>
        )}
        <div
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: "center",
            transition: dragStart ? "none" : "transform 0.2s ease-out",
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
            <MediaUnavailable
              message={t("image_viewer.unavailable")}
              onRetry={error ? () => setReloadKey((value) => value + 1) : undefined}
            />
          )}
        </div>
      </div>
    </MediaFrame>
  );
}
