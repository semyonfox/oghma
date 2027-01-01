"use client";

import { useState } from "react";
import { FileSpec } from "@/lib/notes/state/layout";
import { useSignedUrl } from "./use-signed-url";
import { MediaFrame, MediaUnavailable } from "./viewer-parts";
import useI18n from "@/lib/notes/hooks/use-i18n";

export default function VideoViewer({ file }: { file: FileSpec }) {
  const { t } = useI18n();
  const [reloadKey, setReloadKey] = useState(0);
  const { url: videoSrc, loading, error } = useSignedUrl(file.sourcePath, file.fileId, reloadKey);
  // a signed url can resolve and still fail to play (expired, missing object, bad codec)
  const [failedSrc, setFailedSrc] = useState<string>();

  return (
    <MediaFrame
      title={file.title}
      tools={<span className="text-xs text-text-tertiary opacity-60">{t("video_viewer.label")}</span>}
    >
      <div className="flex-1 flex items-center justify-center bg-surface overflow-hidden">
        {loading ? (
          <p role="status" className="text-sm text-text-tertiary">{t("Loading...")}</p>
        ) : error || !videoSrc || failedSrc === videoSrc ? (
          <MediaUnavailable
            message={t("attachment_viewer.unavailable")}
            className="px-6 text-center"
            onRetry={() => {
              setFailedSrc(undefined);
              setReloadKey((value) => value + 1);
            }}
          />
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
    </MediaFrame>
  );
}
