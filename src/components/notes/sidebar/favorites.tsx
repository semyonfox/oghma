// rewritten for react-complex-tree + Tailwind
import { ChevronUpDownIcon } from "@heroicons/react/24/outline";
import { ROOT_ID, type TreeModel } from "@/lib/notes/types/tree";
import useI18n from "@/lib/notes/hooks/use-i18n";
import useNoteTreeStore from "@/lib/notes/state/tree";
import { useState } from "react";
import SidebarListItem from "./sidebar-list-item";
import {
  ControlledTreeEnvironment,
  Tree,
  type TreeItem,
  TreeItemIndex,
} from "react-complex-tree";
import "react-complex-tree/lib/style.css";
import { NoteModel } from "@/lib/notes/types/note";
import {
  NOTE_DELETED,
  NOTE_PINNED,
  NOTE_SHARED,
} from "@/lib/notes/types/meta";

// convert flat tree to react-complex-tree format
function toFavoritesTree(pinnedTree: TreeModel) {
  const result: Record<TreeItemIndex, TreeItem<NoteModel | undefined>> = {};

  const root = pinnedTree.items["root"];
  if (root) {
    result["root"] = {
      index: "root",
      canMove: false,
      children: root.children,
      data: undefined,
    };
  }

  // Add all other pinned items
  for (const id in pinnedTree.items) {
    if (id === "root") continue;
    const item = pinnedTree.items[id];
    if (!item) continue;

    result[id] = {
      index: id,
      canMove: false,
      children: item.children,
      data: item.data,
    };
  }

  return result;
}

export function Favorites() {
  const { t } = useI18n();
  const { pinnedTree } = useNoteTreeStore();
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [isFold, setFold] = useState(false);

  const treeData = toFavoritesTree(pinnedTree);

  const hasPinned = pinnedTree.items[ROOT_ID]?.children.length > 0;

  const viewState = {
    "favorites-tree": {
      expandedItems: Array.from(expandedIds),
      selectedItems: [],
    },
  };

  const handleToggleExpanded = (item: TreeItem<NoteModel | undefined>) => {
    const itemId = item.index;
    if (typeof itemId === "string") {
      const newExpandedIds = new Set(expandedIds);
      if (expandedIds.has(itemId)) {
        newExpandedIds.delete(itemId);
      } else {
        newExpandedIds.add(itemId);
      }
      setExpandedIds(newExpandedIds);
    }
  };

  if (!hasPinned) {
    return null;
  }

  return (
    <>
      <div className="group flex items-center h-7 px-2 mt-1 sticky top-0 bg-sidebar z-10">
        <span className="flex-1 text-xs font-semibold uppercase tracking-wider text-text-tertiary select-none">
          {t("Favorites")}
        </span>
        <button
          type="button"
          onClick={() => setFold((prev) => !prev)}
          aria-expanded={!isFold}
          aria-label={isFold ? t("Expand") : t("Fold Favorites")}
          title={isFold ? t("Expand") : t("Fold Favorites")}
          className="touch-target-44 flex h-7 w-7 items-center justify-center rounded-radius-sm text-text-tertiary hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100 pointer-coarse:opacity-100"
        >
          <ChevronUpDownIcon className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      {!isFold ? (
        <div>
          <ControlledTreeEnvironment
            items={treeData}
            getItemTitle={(item) => item.data?.title ?? t("Untitled")}
            viewState={viewState}
            onExpandItem={(item) => handleToggleExpanded(item)}
            onCollapseItem={(item) => handleToggleExpanded(item)}
            canDragAndDrop={false}
          >
            <Tree
              treeId="favorites-tree"
              rootItem="root"
              treeLabel={t("Favorites")}
              renderItem={({ item, children, arrow, context }) => {
                const nodeData = item.data;
                const hasChildren = !!(
                  item.children && item.children.length > 0
                );

                return (
                  <div
                    {...context.itemContainerWithChildrenProps}
                    className="flex flex-col"
                  >
                    <div
                      {...context.itemContainerWithoutChildrenProps}
                      className="flex items-center gap-1 px-2 py-1"
                    >
                      {arrow}
                      <SidebarListItem
                        onToggle={() => handleToggleExpanded(item)}
                        isExpanded={
                          typeof item.index === "string" &&
                          expandedIds.has(item.index)
                        }
                        hasChildren={hasChildren}
                        item={
                          nodeData ??
                          ({
                            id: String(item.index),
                            title: "Untitled",
                            deleted: NOTE_DELETED.NORMAL,
                            shared: NOTE_SHARED.PRIVATE,
                            pinned: NOTE_PINNED.PINNED,
                          })
                        }
                      />
                    </div>
                    {children}
                  </div>
                );
              }}
            />
          </ControlledTreeEnvironment>
        </div>
      ) : null}
    </>
  );
};
