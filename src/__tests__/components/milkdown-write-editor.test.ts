// @vitest-environment jsdom

import { fireEvent } from "@testing-library/dom";
import { act, cleanup, render } from "@testing-library/react";
import DOMPurify from "dompurify";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CrepeBuilder } from "@milkdown/crepe/builder";
import { editorViewCtx } from "@milkdown/kit/core";
import MilkdownWriteEditor, {
  collectMermaidPortals,
  createMermaidPreviewHost,
  createSafeHtmlPreview,
  enhanceMilkdownCodeBlocks,
  shouldApplyExternalMarkdown,
} from "@/components/editor/milkdown-write-editor";

const opened = vi.hoisted(() => ({ crepe: undefined as CrepeBuilder | undefined }));
vi.mock("@milkdown/crepe/builder", async (importOriginal) => {
  const original = await importOriginal<typeof import("@milkdown/crepe/builder")>();
  return {
    ...original,
    CrepeBuilder: class extends original.CrepeBuilder {
      constructor(...options: ConstructorParameters<typeof CrepeBuilder>) {
        super(...options);
        opened.crepe = this;
      }
    },
  };
});
vi.mock("@/lib/notes/hooks/use-i18n", () => ({ default: () => ({ t: (key: string) => key }) }));

describe("editing a note written in Obsidian", () => {
  /** types over the word EDIT and returns what the editor saves */
  async function editNote(note: string, typed = "DONE") {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
    const onChange = vi.fn();
    const flushRef: { current: (() => void) | null } = { current: null };
    const view = render(createElement(MilkdownWriteEditor, { value: note, onChange, flushRef }));
    const crepe = opened.crepe;
    if (!crepe) throw new Error("The editor did not open");
    await vi.waitFor(() => expect(crepe.editor.status).toBe("Created"));
    await act(async () => crepe.editor.action((ctx) => {
      const { state, dispatch } = ctx.get(editorViewCtx);
      state.doc.descendants((node, pos) => {
        const at = node.text?.indexOf("EDIT") ?? -1;
        if (at >= 0) dispatch(state.tr.insertText(typed, pos + at, pos + at + 4));
      });
    }));
    flushRef.current?.();
    view.unmount();
    vi.unstubAllGlobals();
    return onChange.mock.lastCall?.[0];
  }

  it.each([
    ["links and embeds", "EDIT [[My_note|a * b]], [[R&D]], [[__init__]] and ![[pic_1.png|300]].\n"],
    ["a list", "- EDIT\n- [[L_1#Top]]\n  - ![[b]]\n"],
    ["a table", "| EDIT     | b |\n| -------- | - |\n| [[a\\|b]] | c |\n"],
    ["a callout", "> [!warning]- Folded [[x]]\n> EDIT\n"],
    ["a code fence title", "```ts title=\"a.ts\" {1,3}\nconst EDIT = 1;\n```\n"],
    ["brackets escaped on purpose", "EDIT \\[\\[a]], [[b]]\nand **\\[\\[c]]** but \\\\[[d]]\n"],
    ["regex and literal references", "EDIT [^a-z] [^A-Z_] [^1] and \\[^2]\n\n[^1]: text\n"],
    ["a callout escaped on purpose", "> \\[!note] EDIT\n"],
    ["everything around the edit", "#tag  \n* one\n\n> [!tip]\n> b\n\n~~~js title=\"b\"\n1\n~~~\n\nEDIT\n"],
  ])("keeps %s", async (_name, note) => {
    expect(await editNote(note)).toBe(note.replace("EDIT", "DONE"));
  });

  it("writes no entity for a space at the start of a line", async () => {
    expect(await editNote("EDIT\n", " so")).toBe("so\n");
    expect(await editNote("a**EDIT**\n", " so")).toBe("a **so**\n");
  });

  it("still escapes brackets that would turn into a link", async () => {
    expect(await editNote("EDIT \\[\\[x]](y) and [see \\[\\[x\\]\\]](https://a.b)\n"))
      .toBe("DONE \\[\\[x]]\\(y) and [see \\[\\[x\\]\\]](https://a.b)\n");
  });
});

describe("showing a note written in Obsidian", () => {
  const lecture = "11111111-1111-4111-8111-111111111111";
  const picture = "22222222-2222-4222-8222-222222222222";

  async function openNote(value: string) {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
    vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(
      url === "/api/notes/wiki-links"
        ? { links: {
          "year-1/fox-studies/2. Dens": { status: "found", id: lecture, media: null },
          "den.png": { status: "found", id: picture, media: { kind: "image", s3Key: "den" } },
          Lost: { status: "missing" },
        } }
        : { url: "/den.png" },
    )));
    const onOpenNote = vi.fn();
    const onChange = vi.fn();
    const view = render(createElement(MilkdownWriteEditor, {
      value, onChange, onOpenNote, currentNoteId: "33333333-3333-4333-8333-333333333333",
    }));
    const crepe = opened.crepe;
    if (!crepe) throw new Error("The editor did not open");
    await vi.waitFor(() => expect(crepe.editor.status).toBe("Created"));
    return { ...view, crepe, onOpenNote, onChange };
  }
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it("shows references and definitions as literal text", async () => {
    const { container } = await openNote("See [^a-z] and [^1].\n\n[^1]: text\n");
    const text = container.querySelector(".ProseMirror")?.textContent;
    expect(text).toContain("See [^a-z] and [^1].");
    expect(text).toContain("[^1]: text");
  });

  it("keeps an answer closed until it is opened, and saves nothing", async () => {
    const note = "> [!success]- Answer\n> A fox\n>\n> > [!tip]\n> > Look down\n";
    const { container, crepe, getByRole, onChange } = await openNote(note);
    const answer = container.querySelector("blockquote");
    expect(answer?.dataset.callout).toBe("success");
    expect(answer?.classList.contains("is-closed")).toBe(true);
    expect(container.querySelector(".oghma-syntax-hidden")?.textContent).toBe("[!success]- ");
    expect(container.querySelector("blockquote blockquote")?.textContent).toContain("Tip");

    fireEvent.click(getByRole("button", { name: "Answer" }));
    expect(container.querySelector("blockquote")?.classList.contains("is-closed")).toBe(false);
    fireEvent.click(getByRole("button", { name: "Answer" }));
    expect(container.querySelector("blockquote")?.classList.contains("is-closed")).toBe(true);
    expect(crepe.getMarkdown()).toBe(note);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("leaves plain and escaped quotes alone", async () => {
    const { container } = await openNote("> A quote\n\ntext\n\n> \\[!note] Not a callout\n");
    expect(container.querySelector("[data-callout]")).toBeNull();
  });

  it("opens links, shows pictures and marks links that go nowhere", async () => {
    const note = "[[year-1/fox-studies/2. Dens#Digging|dens]] [[Lost]] `[[code]]`\n\n| a |\n| - |\n| [[year-1/fox-studies/2. Dens\\|cell]] |\n\n![[den.png|300]]\n";
    const { container, crepe, findByRole, onOpenNote } = await openNote(note);
    const link = await findByRole("link", { name: "dens" });
    expect(await findByRole("link", { name: "cell" })).toBeTruthy();
    fireEvent.click(link);
    expect(onOpenNote).toHaveBeenCalledWith(lecture);

    const lost = container.querySelector<HTMLElement>(".is-missing");
    expect(lost?.textContent).toBe("Lost");
    expect(lost?.title).toBe("No note matches this link");
    expect(container.querySelector("code")?.textContent).toBe("[[code]]");
    const image = await findByRole("img", { name: "den.png" });
    await vi.waitFor(() => expect(image.getAttribute("src")).toBe("/den.png"));
    expect(image.style.width).toBe("300px");
    expect(crepe.getMarkdown()).toBe(note);
  });
});

describe("Milkdown value synchronization", () => {
  it("does not replace the document when a normalized list value echoes through React", () => {
    const emitted = "- first\n- second";

    expect(shouldApplyExternalMarkdown(emitted, emitted)).toBe(false);
    expect(
      shouldApplyExternalMarkdown("- first\n- second\n- third", emitted),
    ).toBe(true);
  });
});

describe("Milkdown spike code controls", () => {
  it("retains a Mermaid source while Milkdown delays inserting its preview host", () => {
    const root = document.createElement("div");
    const sources = new Map([
      ["oghma-mermaid-preview-lazy", "graph TD\nA-->B"],
    ]);

    expect(collectMermaidPortals(root, sources)).toEqual([]);
    expect(sources.has("oghma-mermaid-preview-lazy")).toBe(true);

    const host = createMermaidPreviewHost("oghma-mermaid-preview-lazy");
    root.append(host);
    expect(collectMermaidPortals(root, sources)).toEqual([
      {
        id: "oghma-mermaid-preview-lazy",
        host,
        source: "graph TD\nA-->B",
      },
    ]);
  });

  it("retains the inert Mermaid host after Milkdown reserializes it", () => {
    const host = createMermaidPreviewHost("oghma-mermaid-preview-test");

    document.body.innerHTML = DOMPurify.sanitize(host, {
      ADD_TAGS: ["foreignObject"],
      ADD_ATTR: ["xmlns"],
      HTML_INTEGRATION_POINTS: { foreignobject: true },
    });
    const restored = document.querySelector<HTMLElement>(
      "[data-oghma-mermaid-host]",
    );
    expect(restored?.dataset.oghmaMermaidHost).toBe(
      "oghma-mermaid-preview-test",
    );
  });

  it("leaves diagram controls to the isolated preview viewer", () => {
    document.body.innerHTML = `
      <div id="root">
        <div class="milkdown-code-block">
          <div class="tools">
            <button class="language-button">mermaid</button>
            <div class="tools-button-group">
              <button>Copy</button>
              <button class="preview-toggle-button"><svg></svg>Edit</button>
            </div>
          </div>
          <div class="codemirror-host"></div>
          <div class="preview-panel">
            <div class="preview">
              <div data-oghma-mermaid-host="oghma-mermaid-preview-test"></div>
            </div>
          </div>
        </div>
      </div>`;
    const root = document.querySelector<HTMLElement>("#root")!;

    enhanceMilkdownCodeBlocks(root);
    enhanceMilkdownCodeBlocks(root);

    expect(root.querySelector("[data-oghma-mermaid-action]")).toBeNull();
    expect(
      root.querySelector(".preview-toggle-button")?.getAttribute("aria-label"),
    ).toBe("Edit diagram source");
    expect(
      root.querySelector(".oghma-code-copy")?.getAttribute("aria-label"),
    ).toBe("Copy Mermaid source");
  });

  it("adds accessible wrap and copy controls without touching code text", () => {
    vi.useFakeTimers();
    document.body.innerHTML = `
      <div id="root">
        <div class="milkdown-code-block">
          <div class="tools">
            <button class="language-button">ts<span class="expand-icon"></span></button>
            <div class="tools-button-group"><button>Copy</button><button class="preview-toggle-button"><svg></svg>Hide</button></div>
          </div>
          <div class="codemirror-host"><div class="cm-scroller"><div class="cm-content"><div class="cm-line">const answer = 42;</div><div class="cm-line">export {};</div></div></div></div>
        </div>
      </div>`;
    const root = document.querySelector<HTMLElement>("#root")!;

    enhanceMilkdownCodeBlocks(root);

    const language = root.querySelector<HTMLButtonElement>(".language-button")!;
    const wrap = root.querySelector<HTMLButtonElement>(".oghma-code-wrap")!;
    const copy = root.querySelectorAll<HTMLButtonElement>(".tools-button-group button")[1];
    const preview = root.querySelector<HTMLButtonElement>(".preview-toggle-button")!;
    expect(language.getAttribute("aria-label")).toContain("TypeScript");
    expect(language.childNodes[0]?.textContent).toBe("ts");
    expect(wrap.getAttribute("aria-pressed")).toBe("false");
    expect(copy.getAttribute("aria-label")).toBe("Copy code");
    expect(copy.textContent).toBe("");
    expect(preview.textContent).toBe("");
    expect(preview.getAttribute("aria-label")).toBe("Hide diagram preview");
    expect(root.querySelector<HTMLElement>(".codemirror-host")?.style.getPropertyValue("--oghma-code-host-min-height")).toBe("4rem");

    fireEvent.click(wrap);
    expect(wrap.getAttribute("aria-pressed")).toBe("true");
    expect(root.querySelector(".cm-content")?.classList).toContain("cm-lineWrapping");
    expect(root.querySelector(".cm-content")?.textContent).toBe("const answer = 42;export {};");

    fireEvent.click(copy);
    expect(copy.getAttribute("aria-label")).toBe("Code copied");
    vi.runAllTimers();
    expect(copy.getAttribute("aria-label")).toBe("Copy code");
    vi.useRealTimers();
  });

  it("is idempotent when the observer sees the same block repeatedly", () => {
    document.body.innerHTML = `<div id="root"><div class="milkdown-code-block"><button class="language-button">diff</button><div class="tools-button-group"><button>Copy</button></div></div></div>`;
    const root = document.querySelector<HTMLElement>("#root")!;
    enhanceMilkdownCodeBlocks(root);
    enhanceMilkdownCodeBlocks(root);
    expect(root.querySelectorAll(".oghma-code-wrap")).toHaveLength(1);
  });
});

describe("Milkdown HTML previews", () => {
  it("renders complete safe HTML while preserving its Markdown source", () => {
    const preview = createSafeHtmlPreview("<mark>important</mark>");

    expect(preview).not.toBeNull();
    expect(preview?.innerHTML).toBe("<mark>important</mark>");
    expect(preview?.dataset.rawHtml).toBe("<mark>important</mark>");
  });

  it("rejects incomplete HTML and strips unsafe content", () => {
    expect(createSafeHtmlPreview("<mark>incomplete")).toBeNull();

    const preview = createSafeHtmlPreview(
      '<mark onclick="alert(1)">safe</mark>',
    );
    expect(preview?.innerHTML).toBe("<mark>safe</mark>");
  });
});

describe("Milkdown raw HTML preview", () => {
  it("renders complete safe HTML blocks and preserves their source", () => {
    const source =
      '<table><tbody><tr><td colspan="2">Cell</td></tr></tbody></table>';
    const preview = createSafeHtmlPreview(source);

    expect(preview?.querySelector("table")).not.toBeNull();
    expect(preview?.querySelector("td")?.getAttribute("colspan")).toBe("2");
    expect(preview?.dataset.rawHtml).toBe(source);
  });

  it("removes executable HTML from rendered blocks", () => {
    const preview = createSafeHtmlPreview(
      '<details open><summary>Safe</summary><img src="x" onerror="alert(1)"><script>alert(1)</script></details>',
    );

    expect(preview?.querySelector("details")).not.toBeNull();
    expect(preview?.querySelector("script")).toBeNull();
    expect(preview?.innerHTML).not.toContain("onerror");
  });

  it("leaves individual HTML tokens to inline decorations", () => {
    expect(createSafeHtmlPreview("<mark>")).toBeNull();
    expect(createSafeHtmlPreview("</mark>")).toBeNull();
  });
});
