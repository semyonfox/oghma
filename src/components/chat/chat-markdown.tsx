"use client";

import { memo, useEffect, useState } from "react";
import { loadedMarkdownRenderer, loadMarkdownRenderer } from "@/lib/markdown/lazy-renderer";

function ChatMarkdown({ children }: { children: string }) {
  const [MarkdownRenderer, setMarkdownRenderer] = useState(loadedMarkdownRenderer);
  useEffect(() => {
    if (!MarkdownRenderer) void loadMarkdownRenderer().then((loaded) => setMarkdownRenderer(() => loaded));
  }, [MarkdownRenderer]);
  if (!MarkdownRenderer) {
    return <div className="md-rendered whitespace-pre-wrap" data-markdown-variant="chat">{children}</div>;
  }
  return (
    <MarkdownRenderer variant="chat">
      {children}
    </MarkdownRenderer>
  );
}

// memo stays: the compiler memoises per component, not per item of a .map,
// so without it every earlier part re-parses its markdown on each streamed token
export default memo(ChatMarkdown);
