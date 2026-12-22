// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from "vitest";

const initialize = vi.fn();
const render = vi.fn();

vi.mock("mermaid", () => ({
  default: { initialize, render },
}));

import { renderMermaidElement } from "@/lib/markdown/mermaid";

describe("Mermaid rendering", () => {
  beforeEach(() => {
    initialize.mockClear();
    render.mockReset();
    document.documentElement.className = "dark";
  });

  it("uses strict mode and sanitizes the generated SVG", async () => {
    render.mockResolvedValue({
      svg: '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(1)</script><foreignObject><div xmlns="http://www.w3.org/1999/xhtml"><span class="nodeLabel"><p>Readable label</p></span></div></foreignObject><text>Safe</text></svg>',
    });

    const preview = await renderMermaidElement("flowchart LR\nA-->B");

    expect(initialize).toHaveBeenCalledWith(
      expect.objectContaining({
        securityLevel: "strict",
        startOnLoad: false,
        theme: "base",
        darkMode: true,
        layout: "dagre",
        look: "classic",
        htmlLabels: false,
        flowchart: { useMaxWidth: true },
      }),
    );
    expect(preview.innerHTML).toContain("Safe");
    expect(preview.textContent).toContain("Readable label");
    expect(preview.innerHTML).not.toContain("script");
    expect(preview.innerHTML).not.toContain("onload");
    expect(preview.getAttribute("role")).toBe("img");
    // labels take the Atlas ink colour (the dark-theme fallback in jsdom)
    expect(preview.querySelector("text")?.style.getPropertyValue("fill")).toBe(
      "rgb(236, 236, 238)",
    );
    expect(
      preview.querySelector<HTMLElement>(".nodeLabel")?.style.getPropertyValue("color"),
    ).toBe("rgb(236, 236, 238)");
  });

  it("preserves the diagram's intrinsic width for responsive sizing", async () => {
    render.mockResolvedValue({
      svg: '<svg viewBox="0 0 208 65" width="100%" style="max-width: 208px"><text>A</text></svg>',
    });

    const preview = await renderMermaidElement("flowchart LR\nA-->B");

    expect(
      preview.style.getPropertyValue("--oghma-mermaid-intrinsic-width"),
    ).toBe("208px");
    expect(preview.querySelector("svg")?.style.maxWidth).toBe("208px");
  });

  it("drops off-site loads from the generated SVG and keeps local references", async () => {
    render.mockResolvedValue({
      svg: [
        '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">',
        "<style>@import url(https://evil.example/i.css); .n{background:url('https://evil.example/s')} .m{marker-end:url(#arrow)}</style>",
        '<image href="https://evil.example/p.png?d=secret"/>',
        '<image xlink:href="//evil.example/q.png"/>',
        '<filter><feImage href="https://evil.example/f"/></filter>',
        '<rect style="fill:url(https://evil.example/r)" marker-end="url(#arrow)"/>',
        '<image href="/api/notes/n1/assets?name=a.png"/>',
        "<text>Safe</text></svg>",
      ].join(""),
    });

    const preview = await renderMermaidElement("flowchart LR\nA-->B");

    expect(preview.innerHTML).not.toContain("evil.example");
    expect(preview.innerHTML).toContain("url(#arrow)");
    expect(preview.querySelector('image[href^="/api/notes/"]')).not.toBeNull();
    expect(preview.textContent).toContain("Safe");
  });
});
