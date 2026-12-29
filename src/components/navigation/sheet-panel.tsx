"use client";

import { DialogPanel } from "@headlessui/react";
import { useCallback, type ComponentProps } from "react";
import useSwipeDismiss from "./use-swipe-dismiss";

export default function SheetPanel({
  open,
  onClose,
  direction,
  breakpoint,
  ref,
  style,
  ...props
}: ComponentProps<typeof DialogPanel<"div">> & {
  open: boolean;
  onClose: () => void;
  direction?: "down" | "left" | "right";
  breakpoint?: number;
}) {
  const { ref: setSwipePanel, style: swipeStyle } = useSwipeDismiss({ open, onClose, direction, breakpoint });
  const attachPanel = useCallback((node: HTMLElement | null) => {
    setSwipePanel(node);
    if (typeof ref === "function") ref(node);
    else if (ref) ref.current = node;
  }, [ref, setSwipePanel]);
  return <DialogPanel {...props} ref={attachPanel} style={{ ...style, ...swipeStyle }} />;
}
