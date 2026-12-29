"use client";

import {
  Menu as HeadlessMenu,
  MenuItems as HeadlessMenuItems,
  Popover as HeadlessPopover,
  PopoverPanel as HeadlessPopoverPanel,
  ListboxOptions as HeadlessListboxOptions,
  type ListboxOptionsProps,
  type MenuProps,
  type MenuItemsProps,
  type PopoverProps,
  type PopoverPanelProps,
} from "@headlessui/react";
import { createContext, useCallback, useContext, useRef } from "react";
import SheetHandle from "./sheet-handle";
import useSwipeDismiss from "./use-swipe-dismiss";

const ClosePopup = createContext<() => void>(() => {});

export function Menu({ children, ...props }: MenuProps<"div">) {
  return (
    <HeadlessMenu {...props}>
      {(bag) => (
        <ClosePopup value={bag.close}>
          {typeof children === "function" ? children(bag) : children}
        </ClosePopup>
      )}
    </HeadlessMenu>
  );
}

export function MenuItems({ children, style, ...props }: MenuItemsProps) {
  const close = useContext(ClosePopup);
  const panel = useRef<HTMLElement | null>(null);
  const { ref: setSwipePanel, style: swipeStyle } = useSwipeDismiss({
    open: true,
    onClose: () => {
      const triggerId = panel.current?.getAttribute("aria-labelledby");
      close();
      if (triggerId)
        document.getElementById(triggerId)?.focus({ preventScroll: true });
    },
  });
  const attach = useCallback(
    (node: HTMLElement | null) => {
      panel.current = node;
      setSwipePanel(node);
    },
    [setSwipePanel],
  );
  return (
    <HeadlessMenuItems
      {...props}
      ref={attach}
      style={{ ...style, ...swipeStyle }}
    >
      {(bag) => (
        <>
          <SheetHandle />
          {typeof children === "function" ? children(bag) : children}
        </>
      )}
    </HeadlessMenuItems>
  );
}

export function Popover({ children, ...props }: PopoverProps) {
  return (
    <HeadlessPopover {...props}>
      {(bag) => (
        <ClosePopup value={bag.close}>
          {typeof children === "function" ? children(bag) : children}
        </ClosePopup>
      )}
    </HeadlessPopover>
  );
}

export function PopoverPanel({ children, style, ...props }: PopoverPanelProps) {
  const close = useContext(ClosePopup);
  const { ref: setSwipePanel, style: swipeStyle } = useSwipeDismiss({
    open: true,
    onClose: close,
  });
  return (
    <HeadlessPopoverPanel
      {...props}
      ref={setSwipePanel}
      style={{ ...style, ...swipeStyle }}
    >
      {(bag) => (
        <>
          <SheetHandle />
          {typeof children === "function" ? children(bag) : children}
        </>
      )}
    </HeadlessPopoverPanel>
  );
}

export function ListboxOptions({
  children,
  style,
  ...props
}: ListboxOptionsProps) {
  const options = useRef<HTMLElement | null>(null);
  const { ref: setSwipePanel, style: swipeStyle } = useSwipeDismiss({
    open: true,
    onClose: () => {
      // listboxes expose their cancellation through Escape, including focus return
      options.current?.focus();
      options.current?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    },
  });
  const attach = useCallback(
    (node: HTMLElement | null) => {
      options.current = node;
      setSwipePanel(node);
    },
    [setSwipePanel],
  );
  return (
    <HeadlessListboxOptions
      {...props}
      ref={attach}
      style={{ ...style, ...swipeStyle }}
    >
      {(bag) => (
        <>
          <SheetHandle />
          {typeof children === "function" ? children(bag) : children}
        </>
      )}
    </HeadlessListboxOptions>
  );
}
