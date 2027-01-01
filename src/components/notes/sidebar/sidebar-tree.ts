import { ROOT_ID, type TreeModel } from "@/lib/notes/types/tree";
import { getCycleSafeChildren } from "@/lib/notes/state/tree-cycle";
import type { NoteModel } from "@/lib/notes/types/note";
import type {
  TreeItem as ComplexTreeItem,
  TreeItemIndex,
} from "react-complex-tree";

type SidebarTreeItem = ComplexTreeItem<NoteModel | undefined>;

/** react-complex-tree items for the tree as the View menu shapes it */
export function toSidebarTree(tree: TreeModel) {
  const result: Record<TreeItemIndex, SidebarTreeItem> = {};
  const safeChildren = getCycleSafeChildren(tree);

  for (const id in tree.items) {
    const item = tree.items[id];
    const isRoot = id === ROOT_ID;
    result[id] = {
      index: id,
      canMove: !isRoot,
      canRename: false,
      children: safeChildren[id] ?? [],
      data: isRoot ? undefined : item.data,
      isFolder: isRoot || item.data?.isFolder === true || item.isFolder === true || item.children.length > 0,
    };
  }

  return result;
}
