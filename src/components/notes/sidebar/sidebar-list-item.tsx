// extracted from Notea (MIT License)
// rewritten for App Router + Tailwind (no MUI); now only renders Favorites rows
import { NoteModel } from "@/lib/notes/types/note";
import Link from "next/link";
import React, { FC } from "react";
import { useRouter, usePathname } from "next/navigation";
import { ChevronRightIcon, DocumentIcon, DocumentTextIcon } from "@heroicons/react/24/outline";
import useNoteTreeStore from "@/lib/notes/state/tree";
import useSyncStatusStore from "@/lib/notes/state/sync-status";
import { splitModuleCode } from "@/lib/notes/module-code";
import useI18n from "@/lib/notes/hooks/use-i18n";
import useLayoutStore from "@/lib/notes/state/layout";
import { buildFileSpec } from "@/lib/notes/utils/file-spec";

const TextSkeleton = () => (
  <span className="inline-block w-20 h-4 rounded-radius-sm skeleton" />
);

const SidebarListItem: FC<{
  item: NoteModel;
  onToggle: () => void;
  isExpanded: boolean;
  hasChildren: boolean;
}> = ({ item, onToggle, isExpanded, hasChildren }) => {
  const { t } = useI18n();
  const router = useRouter();
  const pathname = usePathname();
  const initLoaded = useNoteTreeStore((state) => state.initLoaded);
  const setPaneA = useLayoutStore((state) => state.setPaneA);
  const setActivePane = useLayoutStore((state) => state.setActivePane);
  const syncStatus = useSyncStatusStore((s) => s.status[item.id]);

  const activeId = pathname?.startsWith("/notes/")
    ? pathname.split("/")[2] || null
    : null;
  const isActive = activeId === item.id;
  const isFolder = item.isFolder === true || hasChildren;
  const linkHref = isFolder ? "#" : `/notes/${item.id}`;

  const handleClickIcon = (e: Pick<React.SyntheticEvent, "preventDefault" | "stopPropagation">) => {
    e.preventDefault();
    e.stopPropagation();
    onToggle();
  };

  const handleClickItem = (e: React.MouseEvent) => {
    // folders toggle; files navigate through the Link. setting the pane first
    // keeps the url-led loading state for history moves only
    if (isFolder) {
      e.preventDefault();
      onToggle();
      return;
    }
    // a modified click opens a new tab and must leave this tab's pane alone,
    // and the icon handler cancels navigation for its own clicks
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    setPaneA(buildFileSpec(item));
    setActivePane("A");
  };

  const handleDoubleClick = (e: React.MouseEvent) => {
    if (!isFolder) {
      e.preventDefault();
      setPaneA(buildFileSpec(item));
      setActivePane("A");
      router.push(linkHref);
    }
  };

  const emojiMatch = item.title?.match(/\p{Emoji}/u);
  // course folders read as "CT230  Database Systems I" like the mockups
  const splitTitle = isFolder && item.title ? splitModuleCode(item.title) : null;
  const moduleCode = splitTitle?.code ? splitTitle : null;
  const emoji = emojiMatch?.length === 1 ? emojiMatch[0] : undefined;
  const FileIcon = item.title ? DocumentTextIcon : DocumentIcon;
  const accessibleName = [
    item.title || t("Untitled"),
    syncStatus === "modified" ? t("Modified") : null,
    syncStatus === "new" ? t("New") : null,
  ].filter((part): part is string => part !== null).join(", ");

  return (
    <>
      <div
        className={`flex items-center pr-2 overflow-hidden transition-colors duration-200 rounded-radius-sm px-2 py-1.5 cursor-pointer group ${
          isActive ? "atlas-raised text-text font-medium" : "text-text-secondary hover:text-text hover:bg-subtle"
        }`}
        role="treeitem"
        aria-expanded={isFolder ? isExpanded : undefined}
        aria-selected={isActive}
        aria-current={isActive ? "page" : undefined}
      >
        {isFolder && (
          emoji ? (
            <span
              onClick={handleClickIcon}
              className="mr-1 block h-6 w-6 flex-shrink-0 cursor-pointer rounded-radius-sm p-0.5 text-center transition-colors hover:bg-subtle"
              role="button"
              tabIndex={0}
              aria-label={isExpanded ? t("Collapse") : t("Expand")}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  handleClickIcon(e);
                }
              }}
            >
              {emoji}
            </span>
          ) : (
            <button
              className="touch-target-44 rounded-radius-sm hover:bg-subtle transition-colors md:w-6 md:h-6 flex items-center justify-center focus:outline-none focus:ring-2 focus:ring-accent p-2 mr-1 w-7 h-7 flex-shrink-0 transform transition-transform"
              onClick={handleClickIcon}
              aria-label={isExpanded ? t("Collapse") : t("Expand")}
            >
              <ChevronRightIcon className={`w-5 h-5 ${isExpanded ? "rotate-90" : ""}`} aria-hidden="true" />
            </button>
          )
        )}
        <Link
          href={linkHref}
          className="flex min-w-0 flex-1 items-center truncate"
          onClick={handleClickItem}
          onDoubleClick={handleDoubleClick}
          aria-label={accessibleName}
        >
          {!isFolder && (
            <FileIcon className="mr-1 h-4 w-4 flex-shrink-0" aria-hidden="true" />
          )}

          <span
            className={`flex-1 truncate text-sm ${
              syncStatus === "modified"
                ? "text-warning-700 dark:text-warning-400"
                : syncStatus === "new"
                  ? "text-accent"
                  : ""
            }`}
            dir="auto"
          >
            {moduleCode && (
              <span className="mr-2 inline-block w-[46px] font-mono text-[11px] text-text-tertiary">
                {moduleCode.code}
              </span>
            )}
            {(moduleCode
              ? moduleCode.title
              : emoji
                ? item.title.replace(emoji, "").trimStart()
                : item.title) ||
              (initLoaded ? t("Untitled") : <TextSkeleton />)}
            {syncStatus === "modified" && (
              <span
                className="ml-1 font-mono text-warning-700 dark:text-warning-400 text-xs"
                title={t("Modified")}
              >
                M
              </span>
            )}
            {syncStatus === "new" && (
              <span className="ml-1 font-mono text-accent text-xs" title={t("New")}>
                U
              </span>
            )}
          </span>
        </Link>
      </div>

      {isFolder && !hasChildren && isExpanded && (
        <div className="py-1.5 text-text-tertiary select-none">
          {initLoaded ? t("No notes inside") : <TextSkeleton />}
        </div>
      )}
    </>
  );
};

export default SidebarListItem;
