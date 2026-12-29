import { useRouter } from "next/navigation";
import useLayoutStore from "@/lib/notes/state/layout";
import useNoteTreeStore from "@/lib/notes/state/tree";
import { ROOT_ID, type TreeItemModel, type TreeModel } from "@/lib/notes/types/tree";
import { buildFileSpec } from "@/lib/notes/utils/file-spec";

/** ids from the top level down to the item's parent, from the loaded parent links */
export function ancestorPath(tree: TreeModel, id: string): string[] {
  const path: string[] = [];
  let parent = tree.items[id]?.data?.pid;
  for (let depth = 0; parent && parent !== ROOT_ID && depth < 100; depth += 1) {
    path.unshift(parent);
    parent = tree.items[parent]?.data?.pid;
  }
  return path;
}

// notes read without ".md" the way the desktop tree shows them, other files keep their extension
export function displayTitle(item: TreeItemModel, fallback: string): string {
  const title = item.data?.title || fallback;
  return !item.isFolder && /\.md$/i.test(title) && title.length > 3 ? title.slice(0, -3) : title;
}

export function useOpenLibraryItem(layout: "desktop" | "mobile") {
  const router = useRouter();

  return (item: TreeItemModel) => {
    const data = item.data;
    if (!data) return;
    const { setPaneA, openNoteSource, setActivePane } = useLayoutStore.getState();
    const parents = ancestorPath(useNoteTreeStore.getState().tree, item.id);
    const { bundle } = data;
    if (bundle) {
      const pdf = { fileId: bundle.pdfId, fileType: "pdf" as const, title: data.title ? `${data.title}.pdf` : undefined };
      setPaneA(bundle.noteId
        ? { fileId: bundle.noteId, fileType: "note", title: data.title ? `${data.title}.md` : undefined }
        : pdf);
      if (layout === "desktop" && bundle.noteId) openNoteSource(pdf);
      parents.push(item.id);
    } else {
      setPaneA(buildFileSpec(data));
    }
    if (layout === "desktop") setActivePane("A");
    const id = bundle?.noteId ?? bundle?.pdfId ?? item.id;
    const back = layout === "mobile" && parents.length ? `?folder=${encodeURIComponent(parents.join("/"))}` : "";
    router.push(`/notes/${id}${back}`);
  };
}
