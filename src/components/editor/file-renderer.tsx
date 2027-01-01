"use client";

import { Suspense } from "react";
import dynamic from "next/dynamic";
import { FileSpec } from "@/lib/notes/state/layout";
import MarkdownEditor from "./markdown-editor";
import ImageViewer from "./image-viewer";
import VideoViewer from "./video-viewer";
import AttachmentViewer from "./attachment-viewer";
import { ExclamationTriangleIcon } from "@heroicons/react/24/outline";
import useI18n from "@/lib/notes/hooks/use-i18n";

// pdfjs-dist uses browser-only APIs (DOMMatrix) at module scope,
// so it must be excluded from SSR to avoid crashing in Node.js
const PDFViewer = dynamic(() => import("./pdf-viewer"), { ssr: false });

interface FileRendererProps {
  pane: "A" | "B";
  file: FileSpec;
}

function Viewer({ pane, file }: FileRendererProps) {
  const { t } = useI18n();
  switch (file.fileType) {
    case "note":
      return <MarkdownEditor pane={pane} file={file} />;
    case "pdf":
      return <PDFViewer key={file.fileId} file={file} pane={pane} />;
    case "image":
      return <ImageViewer file={file} />;
    case "video":
      return <VideoViewer file={file} />;
    case "text":
    case "attachment":
      return <AttachmentViewer key={`${file.fileId}:${file.sourcePath}:${file.fileType}`} file={file} />;
    default:
      return (
        <div className="w-full h-full flex items-center justify-center text-text-tertiary">
          <div className="text-center">
            <ExclamationTriangleIcon className="w-12 h-12 mb-4 text-error-700 dark:text-error-400 mx-auto" />
            <p className="text-sm font-semibold text-error-700 dark:text-error-400">
              {t("file_renderer.unsupported_type")}
            </p>
          </div>
        </div>
      );
  }
}

/** picks the viewer for a file's type */
export default function FileRenderer(props: FileRendererProps) {
  const { t } = useI18n();
  return (
    <Suspense
      fallback={
        <div className="w-full h-full flex items-center justify-center text-text-tertiary">
          <div className="text-center">
            <div className="w-8 h-8 mx-auto mb-2 border-2 border-border border-t-accent rounded-full animate-spin" />
            <p className="text-sm">{t("Loading...")}</p>
          </div>
        </div>
      }
    >
      <Viewer {...props} />
    </Suspense>
  );
}
