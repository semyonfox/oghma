"use client";

import { FC, useState } from "react";
import { FileSpec } from "@/lib/notes/state/layout";
import { useSignedUrl } from "./use-signed-url";
import useI18n from "@/lib/notes/hooks/use-i18n";

interface VideoViewerProps {
  file: FileSpec;
}

/**
 * Video viewer component with HTML5 controls
 * Supports play, pause, volume, progress, speed, and fullscreen
 */
const VideoViewer: FC<VideoViewerProps> = ({ file }) => {
  const { t } = useI18n();
  const [reloadKey, setReloadKey] = useState(0);
  const { url: videoSrc, loading, error } = useSignedUrl(file.sourcePath, file.fileId, reloadKey);
  // a signed url can resolve and still fail to play (expired, missing object, bad codec)
  const [failedSrc, setFailedSrc] = useState<string>();

  return (
    <div className="h-full flex flex-col bg-surface">
      <div className="flex-shrink-0 px-4 py-3 bg-background border-b border-border-subtle flex items-center justify-between">
        <span className="text-xs text-text-tertiary">{file.title}</span>
        <span className="text-xs text-text-tertiary opacity-60">
          {t("video_viewer.label")}
        </span>
      </div>

      <div className="flex-1 flex items-center justify-center bg-surface overflow-hidden">
        {loading ? (
          <p role="status" className="text-sm text-text-tertiary">{t("Loading...")}</p>
        ) : error || !videoSrc || failedSrc === videoSrc ? (
          <div role="alert" className="flex flex-col items-center gap-2 px-6 text-center text-sm text-text-tertiary">
            <p>{t("attachment_viewer.unavailable")}</p>
            <button
              type="button"
              onClick={() => {
                setFailedSrc(undefined);
                setReloadKey((value) => value + 1);
              }}
              className="min-h-11 rounded-radius-md px-3 font-semibold text-accent hover:bg-subtle"
            >
              {t("Try again")}
            </button>
          </div>
        ) : (
          <video
            src={videoSrc}
            controls
            crossOrigin="anonymous"
            aria-label={file.title || t("video_viewer.label")}
            onError={() => setFailedSrc(videoSrc)}
            className="w-full h-full object-contain bg-black"
          >
            {t("video_viewer.no_support")}
          </video>
        )}
      </div>
    </div>
  );
};

export default VideoViewer;
