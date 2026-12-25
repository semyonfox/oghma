"use client";

import type { MouseEvent } from "react";
import DOMPurify from "dompurify";
import { canvasFileId } from "@/lib/canvas/assignment-materials";

function renderProse(html: string, canvasUrl?: string) {
  if (typeof window === "undefined") return "";
  const clean = DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ["style", "form", "input", "button"],
    // imported styles and app classes could cover the submission controls
    FORBID_ATTR: ["style", "class", "srcset"],
  });
  const document = new DOMParser().parseFromString(clean, "text/html");
  for (const link of document.querySelectorAll("a[href]")) {
    try {
      const url = new URL(link.getAttribute("href") ?? "", canvasUrl);
      if (!["https:", "http:", "mailto:"].includes(url.protocol)) throw new Error();
      link.setAttribute("href", url.href);
      link.setAttribute("target", "_blank");
      link.setAttribute("rel", "noopener noreferrer");
    } catch {
      link.removeAttribute("href");
    }
  }
  for (const image of document.querySelectorAll("img[src]")) {
    try {
      const url = new URL(image.getAttribute("src") ?? "", canvasUrl);
      if (url.protocol !== "https:") throw new Error();
      image.setAttribute("src", url.href);
      image.setAttribute("referrerpolicy", "no-referrer");
      image.setAttribute("loading", "lazy");
    } catch {
      image.remove();
    }
  }
  return document.body.innerHTML;
}

export default function CanvasProse({
  html,
  canvasUrl,
  onFile,
}: {
  html: string;
  canvasUrl?: string;
  onFile?: (file: { id: string; name: string }) => void;
}) {
  function openFile(event: MouseEvent<HTMLDivElement>) {
    const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
    const courseId = canvasUrl?.match(/\/courses\/(\d+)\//)?.[1];
    if (!link || !onFile || !canvasUrl || !courseId) return;
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const id = canvasFileId(link.getAttribute("href") ?? "", canvasUrl, courseId);
    if (!id) return;
    event.preventDefault();
    onFile({ id, name: link.getAttribute("title") || link.textContent?.trim() || id });
  }
  return (
    <div
      onClick={openFile}
      className="space-y-3 text-[15px] leading-relaxed text-text-secondary [overflow-wrap:anywhere] [&_a]:text-accent [&_a]:underline [&_h1]:text-lg [&_h2]:text-base [&_:is(h1,h2,h3)]:font-semibold [&_img]:max-w-full [&_ol]:list-decimal [&_ul]:list-disc [&_:is(ol,ul)]:space-y-1 [&_:is(ol,ul)]:ps-6 [&_table]:block [&_table]:overflow-x-auto [&_:is(td,th)]:border [&_:is(td,th)]:border-border [&_:is(td,th)]:p-2 [&_pre]:overflow-x-auto [&_pre]:rounded-radius-md [&_pre]:bg-subtle [&_pre]:p-3 [&_blockquote]:ps-4 [&_blockquote]:italic [&_del]:line-through"
      dangerouslySetInnerHTML={{ __html: renderProse(html, canvasUrl) }}
    />
  );
}
