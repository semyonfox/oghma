import { useEffect, useState } from "react";

const STORAGE_KEY = "oghma:menu-headings";

// review only, goes once the menu is picked. ?menu=headings shows the group
// names, ?menu=plain hides them again, and the tab remembers the last one
export default function useMenuHeadings(): boolean {
  const [headings, setHeadings] = useState(false);
  useEffect(() => {
    const choice = new URLSearchParams(window.location.search).get("menu");
    if (choice === "headings" || choice === "plain") sessionStorage.setItem(STORAGE_KEY, choice);
    setHeadings(sessionStorage.getItem(STORAGE_KEY) === "headings");
  }, []);
  return headings;
}
