"use client";

import { type ReactNode } from "react";
import useSheetClose from "./use-sheet-close";
import SheetPanel from "./sheet-panel";
import SheetHandle from "./sheet-handle";
import {
  Dialog,
  DialogBackdrop,
  DialogTitle,
} from "@headlessui/react";
import { XMarkIcon } from "@heroicons/react/24/outline";
import useI18n from "@/lib/notes/hooks/use-i18n";

export default function MobileSheet({
  open,
  onClose,
  title,
  children,
  dirty = false,
  closeDisabled = false,
  swipeDisabled = false,
  breakpoint = 640,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  dirty?: boolean;
  closeDisabled?: boolean;
  swipeDisabled?: boolean;
  breakpoint?: 640 | 768;
}) {
  const { t } = useI18n();
  const close = useSheetClose({ onClose, dirty, disabled: closeDisabled });
  return (
    <Dialog open={open} onClose={close} className="relative z-[70]">
      <DialogBackdrop
        transition
        className="fixed inset-0 bg-black/40 transition-opacity duration-150 ease-out data-leave:duration-120 data-[closed]:opacity-0 motion-reduce:transition-none"
      />
      <div className="fixed inset-0 flex items-end justify-center sm:items-center sm:p-4">
        <SheetPanel
          transition
          open={open && !swipeDisabled} onClose={close} breakpoint={breakpoint}
          className="flex max-h-[85dvh] w-full max-w-lg flex-col overflow-hidden overscroll-contain rounded-t-radius-2xl border border-border bg-surface-overlay pb-[var(--safe-bottom)] text-text shadow-float transition-[transform,translate,opacity] duration-150 ease-out data-leave:duration-120 data-[closed]:translate-y-4 data-[closed]:opacity-0 motion-reduce:transition-none sm:rounded-radius-2xl"
        >
          {!swipeDisabled && <SheetHandle className={breakpoint === 768 ? "md:hidden" : "sm:hidden"} />}
          <div data-sheet-drag className="touch-none select-none flex min-h-16 shrink-0 items-center gap-3 border-b border-border-subtle px-4">
            <DialogTitle className="min-w-0 flex-1 truncate text-lg font-semibold">
              {title}
            </DialogTitle>
            <button
              type="button"
              className="ui-icon-button"
              onClick={close}
              disabled={closeDisabled}
              aria-label={t("Close")}
            >
              <XMarkIcon className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
          <div className="min-h-0 overflow-y-auto overscroll-contain p-3">
            {children}
          </div>
        </SheetPanel>
      </div>
    </Dialog>
  );
}
