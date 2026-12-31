"use client";

import { Suspense, useEffect, useEffectEvent } from "react";
import { useSearchParams } from "next/navigation";
import { OPEN_LINKS, type OpenName, type OpenPage } from "@/lib/global-search/open-links";

interface OpenFromLinkProps<P extends OpenPage> {
  page: P;
  onOpen: (name: OpenName<P>) => void;
}

function Reader<P extends OpenPage>({ page, onOpen }: OpenFromLinkProps<P>) {
  const asked = useSearchParams().get("open");
  const open = useEffectEvent((value: string) => {
    // dropped from the address and checked against it, so Back, reload or a remount don't open it again
    const url = new URL(window.location.href);
    if (url.searchParams.get("open") !== value) return;
    url.searchParams.delete("open");
    window.history.replaceState(null, "", url);
    const names: readonly OpenName<P>[] = OPEN_LINKS[page];
    const name = names.find((candidate) => candidate === value);
    if (name) onOpen(name);
  });
  useEffect(() => {
    if (asked) open(asked);
  }, [asked]);
  return null;
}

/** opens the dialog, view or row named by a ?open= link */
export default function OpenFromLink<P extends OpenPage>(props: OpenFromLinkProps<P>) {
  return (
    <Suspense>
      <Reader {...props} />
    </Suspense>
  );
}
