import type { CrepeLocale } from "@milkdown/crepe";
import type { BlockEditFeatureConfig } from "@milkdown/crepe/feature/block-edit";
import type { TopBarFeatureConfig } from "@milkdown/crepe/feature/top-bar";
import { editorViewCtx } from "@milkdown/kit/core";
import { redo, redoDepth, undo, undoDepth } from "@milkdown/kit/prose/history";
import type { Translate } from "@/lib/i18n/translate";

const NOTE_LINK_ICON = `<svg class="oghma-note-link-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3.75h7l3 3v5.5M14 3.75v3h3M9.5 14.5l-1 1a2.12 2.12 0 0 0 3 3l1.25-1.25m1.75-2.75 1-1a2.12 2.12 0 0 0-3-3l-1.25 1.25m-.75 4.25 4-4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

const UNDO_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5 4 10l5 5M4 10h10a6 6 0 0 1 6 6v3" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const REDO_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5 5 5-5 5m5-5H10a6 6 0 0 0-6 6v3" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const menuArrow = (kind: "format" | "insert") =>
  `<svg class="oghma-${kind}-menu" viewBox="0 0 20 20" aria-hidden="true"><path d="m5 8 5 5 5-5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

export function milkdownLocale(t: Translate): Partial<CrepeLocale> {
  return {
    "format.bold": t("Bold"),
    "format.italic": t("Italic"),
    "format.strikethrough": t("Strikethrough"),
    "format.inlineCode": t("Inline code"),
    "format.link": t("Link"),
    "block.paragraph": t("Paragraph"),
    "block.heading1": t("Heading 1"),
    "block.heading2": t("Heading 2"),
    "block.heading3": t("Heading 3"),
    "block.heading4": t("Heading 4"),
    "block.heading5": t("Heading 5"),
    "block.heading6": t("Heading 6"),
    "block.quote": t("Quote"),
    "block.divider": t("Divider"),
    "block.image": t("Image"),
    "block.table": t("Table"),
    "block.bulletList": t("Bullet list"),
    "block.orderedList": t("Numbered list"),
    "block.taskList": t("Checklist"),
    "block.codeBlock": t("Code block"),
    "block.mathBlock": t("Maths block"),
    "slashMenu.textGroup": t("Text"),
    "slashMenu.listGroup": t("Lists"),
    "slashMenu.advancedGroup": t("Insert"),
    "slashMenu.text": t("Text"),
    "slashMenu.bulletList": t("Bullet list"),
    "slashMenu.orderedList": t("Numbered list"),
    "slashMenu.taskList": t("Checklist"),
    "slashMenu.codeBlock": t("Code block"),
    "slashMenu.math": t("Maths block"),
  };
}

export function milkdownMenus(
  t: Translate,
  onReference: (from: number, to: number) => void,
): { blockEdit: BlockEditFeatureConfig; topBar: TopBarFeatureConfig } {
  return {
    blockEdit: {
      buildMenu: (builder) => {
        // Enter can arrive before Crepe updates the highlighted slash command
        const items = builder.build().flatMap((group) => group.items);
        const commands = items.map(({ label, onRun }) => ({
          label: label.toLowerCase(),
          onRun,
        }));
        items.forEach((item, index) => {
          item.onRun = (ctx) => {
            const view = ctx.get(editorViewCtx);
            const { empty, $from } = view.state.selection;
            if (!view.hasFocus() || !empty || $from.parentOffset !== $from.parent.content.size) {
              return;
            }
            const query = $from.parent.textContent.replace(/^\//, "").toLowerCase();
            const selected = commands[index];
            const match = selected.label.includes(query)
              ? selected
              : commands.find((command) => command.label.includes(query));
            match?.onRun?.(ctx);
          };
        });
      },
    },
    topBar: {
      buildTopBar: (builder) => {
        builder.getGroup("insert").addItem("note-reference", {
          icon: NOTE_LINK_ICON,
          label: t("Reference note"),
          active: () => false,
          onRun: (ctx) => {
            const { from, to } = ctx.get(editorViewCtx).state.selection;
            onReference(from, to);
          },
        });
        // keep Crepe's schema-aware commands and selection handling in both layouts
        const items = builder.build().flatMap((group) => group.items);
        const heading = items.find((item) => item.selector);
        const format = [
          "bold",
          "italic",
          "strikethrough",
          "code",
          "bullet-list",
          "ordered-list",
          "task-list",
          "quote",
        ];
        const insert = ["note-reference", "link", "image", "table", "code-block", "math", "hr"];
        builder.clear();
        if (heading) builder.addGroup("heading", "Heading").addItem(heading.key, heading);
        const history = builder.addGroup("history", "History");
        for (const [key, label, icon, command, depth] of [
          ["undo", t("Undo"), UNDO_ICON, undo, undoDepth],
          ["redo", t("Redo"), REDO_ICON, redo, redoDepth],
        ] as const) {
          history.addItem(key, {
            icon,
            label,
            active: () => false,
            disabled: (ctx) => !depth(ctx.get(editorViewCtx).state),
            onRun: (ctx) => {
              const view = ctx.get(editorViewCtx);
              command(view.state, view.dispatch);
              view.focus();
            },
          });
        }
        const actions = builder.addGroup("actions", "Actions");
        for (const key of [...format, "link", "note-reference"]) {
          const item = items.find((action) => action.key === key);
          if (item) actions.addItem(key, item);
        }
        for (const [kind, title, keys] of [
          ["format", t("Format"), format],
          ["insert", t("Insert"), insert],
        ] as const) {
          const options = keys.flatMap((key) => {
            const action = items.find((item) => item.key === key);
            return action?.label && action.onRun ? [{ label: action.label, onSelect: action.onRun }] : [];
          });
          actions.addItem(kind, {
            icon: "",
            active: () => false,
            selector: { activeLabel: () => title, options, chevronIcon: menuArrow(kind) },
          });
        }
      },
    },
  };
}
