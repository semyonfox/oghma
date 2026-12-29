"use client";

import { DialogPanel } from "@headlessui/react";
import type { ComponentProps } from "react";
import useSwipeDismiss from "./use-swipe-dismiss";

export default function SheetPanel({
  open,
  onClose,
  direction,
  breakpoint,
  ...props
}: ComponentProps<typeof DialogPanel<"div">> & {
  open: boolean;
  onClose: () => void;
  direction?: "down" | "left" | "right";
  breakpoint?: number;
}) {
  const swipe = useSwipeDismiss({ open, onClose, direction, breakpoint });
  return <DialogPanel {...props} {...swipe} />;
}
