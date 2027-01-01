"use client";

import { useLayoutEffect, useState, type ReactNode } from "react";
import {
  Dialog,
  DialogBackdrop,
  DialogTitle,
} from "@headlessui/react";
import { XMarkIcon } from "@heroicons/react/24/outline";
import useSheetClose from "@/components/navigation/use-sheet-close";
import SheetPanel from "@/components/navigation/sheet-panel";
import SheetHandle from "@/components/navigation/sheet-handle";
import useI18n from "@/lib/notes/hooks/use-i18n";

interface CalendarDialogProps {
  open?: boolean;
  onClose: () => void;
  title: string;
  closeDisabled?: boolean;
  dirty?: boolean;
  className?: string;
  children: ReactNode;
}

export default function CalendarDialog({
  open = true,
  onClose,
  title,
  closeDisabled = false,
  dirty = false,
  className = "sm:max-w-lg",
  children,
}: CalendarDialogProps) {
  const { t } = useI18n();
  // headless ui only hides the page behind a dialog that opens after it has mounted
  const [mounted, setMounted] = useState(false);
  useLayoutEffect(() => setMounted(true), []);
  const close = useSheetClose({ onClose, dirty, disabled: closeDisabled });

  return (
    <Dialog open={open && mounted} onClose={close} className="relative z-[70]">
      <DialogBackdrop className="fixed inset-0 bg-black/50 backdrop-blur-[1px]" />
      <div className="fixed inset-0 flex items-end justify-center sm:items-center sm:p-4">
        <SheetPanel
          open={open} onClose={close}
          data-testid="calendar-dialog-panel"
          className={`flex max-h-[calc(100dvh-0.5rem)] w-full flex-col overflow-hidden rounded-t-radius-lg border border-border-subtle bg-surface-overlay shadow-xl sm:rounded-radius-lg ${className}`}
        >
          <SheetHandle />
          <div data-sheet-drag className="touch-none select-none flex h-12 shrink-0 items-center justify-between border-b border-border-subtle px-4">
            <DialogTitle className="truncate text-sm font-medium text-text-secondary">
              {title}
            </DialogTitle>
            <button
              type="button"
              onClick={close}
              disabled={closeDisabled}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-radius-md text-text-tertiary hover:bg-subtle hover:text-text-secondary disabled:opacity-50"
              aria-label={t("Close")}
            >
              <XMarkIcon className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
          {children}
        </SheetPanel>
      </div>
    </Dialog>
  );
}
