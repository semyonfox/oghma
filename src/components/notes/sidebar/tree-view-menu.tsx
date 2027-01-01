"use client";

import { Popover, PopoverPanel } from "@/components/navigation/swipe-popups";

import SheetHandle from "@/components/navigation/sheet-handle";
import useSwipeDismiss from "@/components/navigation/use-swipe-dismiss";

import { Fragment, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { PopoverButton } from "@headlessui/react";
import { AdjustmentsHorizontalIcon, ArrowPathIcon, CheckIcon } from "@heroicons/react/24/outline";
import useI18n from "@/lib/notes/hooks/use-i18n";
import type { TreeViewSettings } from "@/lib/notes/tree-view-settings";

const headingClass =
  "px-2.5 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-text-tertiary";
const optionClass =
  "flex min-h-11 w-full items-center gap-2 rounded-radius-sm px-2.5 text-left text-sm text-text-secondary hover:bg-subtle hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent md:min-h-8 md:text-[13px]";

interface TreeViewMenuProps {
  view: TreeViewSettings;
  /** classified topics across the user's study maps, shown beside Tags while Folders is on */
  topicsReady: number;
  showHint: boolean;
  /** the tree keeps itself current, so a manual refresh lives here instead of in the header */
  refreshing: boolean;
  onRefresh: () => void;
  onChange: (patch: Partial<TreeViewSettings>) => void;
  onDismissHint: () => void;
}

const HINT_WIDTH = 256;

/** V2: a one-off pointer at the View button. it's portalled because the tree panel clips its overflow */
function ViewHint({ anchor, onDismiss }: { anchor: HTMLElement; onDismiss: () => void }) {
  const { t } = useI18n();
  const { ref: attachSwipe, style: swipeStyle } = useSwipeDismiss({ open: true, onClose: onDismiss });
  const [rect, setRect] = useState<DOMRect | null>(null);
  useLayoutEffect(() => {
    const measure = () => setRect(anchor.getBoundingClientRect());
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [anchor]);
  if (!rect) return null;
  const width = Math.min(HINT_WIDTH, window.innerWidth - 16);
  const left = Math.max(8, Math.min(rect.left + rect.width / 2 - 24, window.innerWidth - width - 8));
  return createPortal(
    <div
      ref={attachSwipe}
      role="dialog"
      aria-label={t("View")}
      className="fixed z-[55] rounded-radius-lg border border-border bg-surface-overlay p-3 text-sm shadow-float"
      style={{ top: rect.bottom + 8, left, width, ...swipeStyle }}
    >
      <SheetHandle />
      <span
        className="absolute -top-1.5 h-3 w-3 rotate-45 border-l border-t border-border bg-surface"
        style={{ left: rect.left + rect.width / 2 - left - 6 }}
        aria-hidden="true"
      />
      <p className="font-medium text-text">{t("Your files are in, as Canvas had them.")}</p>
      <p className="mt-1 text-text-secondary">
        {t("Once a study map sorts them into topics, switch to Tags here.")}
      </p>
      <div className="mt-2 flex justify-end">
        <button
          type="button"
          onClick={onDismiss}
          className="min-h-11 rounded-radius-md bg-action px-3 text-sm font-medium text-on-action hover:bg-action-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent md:min-h-8"
        >
          {t("Got it")}
        </button>
      </div>
    </div>,
    document.body,
  );
}

export function TreeViewMenu({ view, topicsReady, showHint, refreshing, onRefresh, onChange, onDismissHint }: TreeViewMenuProps) {
  const { t } = useI18n();
  const [wrapper, setWrapper] = useState<HTMLDivElement | null>(null);
  const choices: Array<{
    heading: string;
    options: Array<{ label: string; checked: boolean; patch: Partial<TreeViewSettings>; hint?: string }>;
    anyOf?: boolean;
    joined?: boolean;
  }> = [
    {
      heading: t("Group by"),
      options: [
        { label: t("Folders"), checked: view.group === "folders", patch: { group: "folders" } },
        {
          label: t("Tags"),
          checked: view.group === "tags",
          patch: { group: "tags" },
          hint:
            view.group === "folders" && topicsReady > 0 ? t("{count} topics ready", { count: topicsReady }) : undefined,
        },
      ],
    },
    {
      heading: t("Show"),
      anyOf: true,
      joined: true,
      options: [
        {
          label: t("Hide finished courses"),
          checked: view.hideFinished,
          patch: { hideFinished: !view.hideFinished },
        },
        { label: t("Images and files"), checked: view.showFiles, patch: { showFiles: !view.showFiles } },
      ],
    },
    {
      heading: t("Tag marks on rows"),
      options: [
        { label: t("Dots"), checked: view.marks === "dots", patch: { marks: "dots" } },
        { label: t("Icon badge"), checked: view.marks === "badge", patch: { marks: "badge" } },
        { label: t("Off"), checked: view.marks === "off", patch: { marks: "off" } },
      ],
    },
    {
      heading: t("Sort"),
      options: [
        { label: t("Name"), checked: view.sort === "name", patch: { sort: "name" } },
        { label: t("Recently edited"), checked: view.sort === "recent", patch: { sort: "recent" } },
      ],
    },
  ];

  return (
    <div ref={setWrapper} className="relative">
      <Popover>
        <PopoverButton
          className="ui-icon-button data-[open]:bg-subtle"
          title={t("View")}
          aria-label={t("View")}
          onClick={() => {
            if (showHint) onDismissHint();
          }}
        >
          <AdjustmentsHorizontalIcon className="h-[18px] w-[18px]" aria-hidden="true" />
        </PopoverButton>
        <PopoverPanel
          anchor="bottom end"
          transition
          role="menu"
          aria-label={t("View")}
          className="z-[60] w-64 max-w-[calc(100vw-1rem)] rounded-radius-lg border border-border bg-surface-overlay p-1 text-text shadow-float origin-top-right transition-[scale,opacity] duration-150 ease-out data-closed:scale-95 data-closed:opacity-0 data-leave:duration-120 rtl:origin-top-left motion-reduce:transition-none motion-reduce:data-closed:scale-100 [--anchor-gap:6px] [--anchor-padding:8px] focus:outline-none"
        >
          {choices.map(({ heading, options, anyOf, joined }) => (
            <Fragment key={heading}>
              <div role="group" aria-label={heading}>
                <p className={headingClass}>{heading}</p>
                {options.map(({ label, checked, patch, hint }) => (
                  <button
                    key={label}
                    type="button"
                    role={anyOf ? "menuitemcheckbox" : "menuitemradio"}
                    aria-checked={checked}
                    className={optionClass}
                    onClick={() => onChange(patch)}
                  >
                    <span className="min-w-0 flex-1 truncate">{label}</span>
                    {hint && <span className="shrink-0 text-xs text-accent">{hint}</span>}
                    <CheckIcon
                      className={`h-4 w-4 shrink-0 text-accent ${checked ? "" : "invisible"}`}
                      aria-hidden="true"
                    />
                  </button>
                ))}
              </div>
              {!joined && <div className="my-1 h-px bg-border-subtle" />}
            </Fragment>
          ))}
          <button
            type="button"
            role="menuitem"
            className={`${optionClass} disabled:opacity-50`}
            disabled={refreshing}
            aria-busy={refreshing}
            onClick={onRefresh}
          >
            <ArrowPathIcon className={`h-4 w-4 shrink-0 ${refreshing ? "animate-spin" : ""}`} aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">{t("Refresh notes")}</span>
          </button>
        </PopoverPanel>
      </Popover>

      {showHint && wrapper && <ViewHint anchor={wrapper} onDismiss={onDismissHint} />}
    </div>
  );
}
