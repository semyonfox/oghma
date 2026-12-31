"use client";

import { Menu, MenuItems } from "@/components/navigation/swipe-popups";

import { useState, type ComponentType, type SVGProps } from "react";
import { MenuButton, MenuItem } from "@headlessui/react";
import { XMarkIcon } from "@heroicons/react/24/outline";
import useI18n from "@/lib/notes/hooks/use-i18n";
import useLayoutStore, { sideTabs, type FileSpec } from "@/lib/notes/state/layout";
import { FILE_DRAG_MIME } from "@/lib/notes/utils/file-spec";

export const SIDE_TAB_MIME = "application/x-oghmanotes-side-tab";

interface SidePanelTabProps {
  id: string;
  panelId: string;
  title: string;
  tooltip: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  active: boolean;
  unsaved?: boolean;
  file?: FileSpec;
  onShow: () => void;
  onClose: () => void;
}

export default function SidePanelTab({
  id, panelId, title, tooltip, icon: Icon, active, unsaved, file, onShow, onClose,
}: SidePanelTabProps) {
  const { t } = useI18n();
  const moveSideTab = useLayoutStore((s) => s.moveSideTab);
  const closeOtherSideTabs = useLayoutStore((s) => s.closeOtherSideTabs);
  const [dragging, setDragging] = useState(false);

  const move = (by: number) => {
    moveSideTab(id, sideTabs(useLayoutStore.getState()).indexOf(id) + by);
  };
  const actions = [
    { label: t("Close"), run: onClose },
    { label: t("Close other tabs"), run: () => closeOtherSideTabs(id) },
    { label: t("Move earlier"), run: () => move(-1) },
    { label: t("Move later"), run: () => move(1) },
  ];

  return (
    <Menu
      as="div"
      role="presentation"
      draggable
      onDragStart={(event: React.DragEvent) => {
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData(SIDE_TAB_MIME, id);
        if (file) event.dataTransfer.setData(FILE_DRAG_MIME, JSON.stringify({ file, sourcePane: "B" }));
        setDragging(true);
      }}
      onDragEnd={() => setDragging(false)}
      onAuxClick={(event: React.MouseEvent) => {
        if (event.button === 1) onClose();
      }}
      onContextMenu={(event: React.MouseEvent<HTMLElement>) => {
        event.preventDefault();
        event.currentTarget.querySelector<HTMLButtonElement>("[data-tab-menu]")?.click();
      }}
      className={`group relative flex max-w-48 shrink-0 items-stretch border-b-2 -mb-px transition-colors ${
        active ? "border-accent text-text" : "border-transparent text-text-tertiary hover:text-text"
      } ${dragging ? "opacity-50" : ""}`}
    >
      <button
        type="button"
        role="tab"
        id={`tab-${id}`}
        data-side-tab={id}
        aria-selected={active}
        aria-controls={active ? panelId : undefined}
        aria-keyshortcuts="Delete Control+Shift+ArrowLeft Control+Shift+ArrowRight"
        tabIndex={active ? 0 : -1}
        onClick={onShow}
        onKeyDown={(event) => {
          if (event.key === "Delete") onClose();
        }}
        title={tooltip}
        className="flex min-h-11 min-w-0 flex-1 items-center gap-1.5 pl-2 pr-8 text-sm font-medium focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
      >
        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="truncate">{title}</span>
        {unsaved && (
          <>
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-warning-500" aria-hidden="true" />
            <span className="sr-only">{t("Unsaved")}</span>
          </>
        )}
      </button>
      {/* keyboard and screen reader users close with Delete */}
      <button
        type="button"
        tabIndex={-1}
        aria-hidden="true"
        onClick={onClose}
        className={`absolute right-1 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-radius-sm hover:bg-subtle hover:text-text pointer-coarse:h-11 pointer-coarse:w-7 ${
          active ? "" : "pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100"
        }`}
      >
        <XMarkIcon className="h-3.5 w-3.5" />
      </button>
      <MenuButton
        data-tab-menu
        tabIndex={-1}
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-2 bottom-0 h-0 w-0 opacity-0"
      />
      <MenuItems
        anchor="bottom start"
        className="z-[60] min-w-44 rounded-radius-md border border-border-subtle bg-surface-overlay p-1 shadow-xl focus:outline-none"
      >
        {actions.map(({ label, run }) => (
          <MenuItem key={label}>
            <button
              type="button"
              onClick={run}
              className="flex min-h-9 w-full items-center rounded-radius-sm px-2.5 text-left text-sm text-text-secondary data-[focus]:bg-subtle data-[focus]:text-text pointer-coarse:min-h-11"
            >
              {label}
            </button>
          </MenuItem>
        ))}
      </MenuItems>
    </Menu>
  );
}
