import DOMPurify, { type DOMPurify as Purifier } from "dompurify";
import { isSameOriginUrl } from "./same-origin";

let diagramSequence = 0;

// chat renders diagrams too and retrieved documents can steer them, so nothing
// in one may load from another origin (an image node would beacon chat content)
const CSS_URL = /url\(\s*(['"]?)(.*?)\1\s*\)/gi;

function stripRemoteCss(css: string) {
  return css
    .replace(/@import[^;]*;?/gi, "")
    .replace(/image-set\([^)]*\)/gi, "none")
    .replace(CSS_URL, (match, _quote: string, url: string) =>
      isSameOriginUrl(url) ? match : "none",
    );
}

let diagramPurifier: Purifier | undefined;

function purifier() {
  if (diagramPurifier) return diagramPurifier;
  // its own instance, so these hooks never touch DOMPurify use elsewhere
  const instance = DOMPurify(window);
  instance.addHook("uponSanitizeElement", (node, event) => {
    if (event.tagName === "style" && node.textContent) {
      node.textContent = stripRemoteCss(node.textContent);
    }
  });
  instance.addHook("uponSanitizeAttribute", (node, event) => {
    const name = event.attrName;
    // links only navigate on a click, every other href loads on render
    if ((name === "href" || name === "xlink:href") && node.nodeName.toLowerCase() !== "a") {
      if (!isSameOriginUrl(event.attrValue.trim())) event.keepAttr = false;
      return;
    }
    if (/url\(|image-set\(|@import/i.test(event.attrValue)) {
      event.attrValue = stripRemoteCss(event.attrValue);
    }
  });
  diagramPurifier = instance;
  return instance;
}

// Atlas palette for diagrams, read from the live theme tokens so diagrams
// follow light and dark mode. Fallbacks are the dark-theme values.
function atlasDiagramColours() {
  const style = getComputedStyle(document.documentElement);
  const raw = (name: string) => style.getPropertyValue(name).trim();
  // mermaid derives shades with khroma, which only parses hex/rgb/hsl, so the
  // oklch and translucent Atlas tokens are flattened onto the surface first
  const surface = toOpaqueHex(raw("--color-surface"), "#000000") ?? "#16171a";
  const token = (name: string, fallback: string) =>
    toOpaqueHex(raw(name), surface) ?? fallback;
  return {
    text: token("--color-text", "#ececee"),
    muted: token("--color-text-tertiary", "#a3a5ac"),
    surface,
    elevated: token("--color-surface-elevated", "#1c1d21"),
    border: token("--color-border-strong", "#3a3d43"),
    accentSoft: token("--color-accent-soft", "#24262b"),
    font: raw("--font-sans") || "ui-sans-serif, system-ui, sans-serif",
  };
}

let swatch: CanvasRenderingContext2D | null | undefined;

function toOpaqueHex(colour: string, backdrop: string) {
  if (!colour) return null;
  if (/^#[0-9a-f]{6}$/i.test(colour)) return colour;
  swatch ??= document
    .createElement("canvas")
    .getContext("2d", { willReadFrequently: true });
  if (!swatch) return null;
  swatch.fillStyle = backdrop;
  swatch.fillRect(0, 0, 1, 1);
  swatch.fillStyle = colour;
  swatch.fillRect(0, 0, 1, 1);
  const [r, g, b] = swatch.getImageData(0, 0, 1, 1).data;
  return `#${[r, g, b].map((c) => c.toString(16).padStart(2, "0")).join("")}`;
}

export async function renderMermaidElement(source: string) {
  const { default: mermaid } = await import("mermaid");
  const dark = document.documentElement.classList.contains("dark");
  const colours = atlasDiagramColours();

  mermaid.initialize({
    startOnLoad: false,
    layout: "layered",
    // the shared layout ignores the sides its edges name and tangles them
    architecture: { layout: "compass" },
    securityLevel: "strict",
    suppressErrorRendering: true,
    theme: "base",
    darkMode: dark,
    themeVariables: {
      background: colours.surface,
      primaryColor: colours.elevated,
      primaryTextColor: colours.text,
      primaryBorderColor: colours.border,
      secondaryColor: colours.accentSoft,
      tertiaryColor: colours.surface,
      lineColor: colours.muted,
      textColor: colours.text,
      fontFamily: colours.font,
    },
    flowchart: { useMaxWidth: true },
  });

  const id = `oghma-mermaid-${Date.now()}-${diagramSequence++}`;
  const { svg } = await mermaid.render(id, source);
  const preview = document.createElement("div");
  preview.className = "oghma-mermaid-diagram";
  preview.setAttribute("role", "img");
  preview.setAttribute("aria-label", "Mermaid diagram preview");
  preview.innerHTML = purifier().sanitize(svg, {
    ADD_TAGS: ["foreignObject"],
    ADD_ATTR: ["xmlns"],
    HTML_INTEGRATION_POINTS: { foreignobject: true },
  });
  const renderedSvg = preview.querySelector<SVGSVGElement>("svg");
  const viewBoxWidth = Number(renderedSvg?.getAttribute("viewBox")?.trim().split(/\s+/)[2]);
  if (Number.isFinite(viewBoxWidth) && viewBoxWidth > 0) {
    preview.style.setProperty(
      "--oghma-mermaid-intrinsic-width",
      `${viewBoxWidth}px`,
    );
  }
  preview
    .querySelectorAll<SVGForeignObjectElement>("foreignObject")
    .forEach((foreignObject) => {
      if (!foreignObject.closest("svg")) {
        foreignObject.remove();
        return;
      }
      foreignObject.querySelectorAll<HTMLElement>("*").forEach((label) => {
        label.style.setProperty("color", colours.text, "important");
      });
    });
  preview.querySelectorAll<SVGElement>("text, tspan").forEach((label) => {
    label.style.setProperty("color", colours.text, "important");
    label.style.setProperty("fill", colours.text, "important");
  });
  return preview;
}
