"use client";

import type { ReactNode } from "react";
import {
  Dialog,
  DialogBackdrop,
  DialogPanel,
  DialogTitle,
} from "@headlessui/react";
import { XMarkIcon } from "@heroicons/react/24/outline";
import SheetHandle from "@/components/navigation/sheet-handle";
import useSwipeDismiss from "@/components/navigation/use-swipe-dismiss";
import useI18n from "@/lib/notes/hooks/use-i18n";

interface CalendarDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  closeDisabled?: boolean;
  className?: string;
  children: ReactNode;
}

export default function CalendarDialog({
  open,
  onClose,
  title,
  closeDisabled = false,
  className = "sm:max-w-lg",
  children,
}: CalendarDialogProps) {
  const { t } = useI18n();
  const swipe = useSwipeDismiss({ open, onClose });

  return (
    <Dialog open={open} onClose={onClose} className="relative z-[70]">
      <DialogBackdrop className="fixed inset-0 bg-black/50 backdrop-blur-[1px]" />
      <div className="fixed inset-0 flex items-end justify-center sm:items-center sm:p-4">
        <DialogPanel
          {...swipe}
          data-testid="calendar-dialog-panel"
          className={`flex max-h-[calc(100dvh-0.5rem)] w-full flex-col overflow-hidden rounded-t-radius-lg border border-border-subtle bg-surface-overlay shadow-xl sm:rounded-radius-lg ${className}`}
        >
          <SheetHandle />
          <div className="flex h-12 shrink-0 items-center justify-between border-b border-border-subtle px-4">
            <DialogTitle className="truncate text-sm font-medium text-text-secondary">
              {title}
            </DialogTitle>
            <button
              type="button"
              onClick={onClose}
              disabled={closeDisabled}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-radius-md text-text-tertiary hover:bg-subtle hover:text-text-secondary disabled:opacity-50"
              aria-label={t("Close")}
            >
              <XMarkIcon className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
          {children}
        </DialogPanel>
      </div>
    </Dialog>
  );
}
