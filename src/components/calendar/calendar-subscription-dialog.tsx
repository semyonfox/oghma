"use client";

import {
  Dialog,
  DialogBackdrop,
  DialogPanel,
  DialogTitle,
} from "@headlessui/react";
import { XMarkIcon } from "@heroicons/react/24/outline";
import CalendarSubscription from "@/components/calendar/calendar-subscription";
import useSwipeDismiss from "@/components/navigation/use-swipe-dismiss";
import useI18n from "@/lib/notes/hooks/use-i18n";

interface CalendarSubscriptionDialogProps {
  open: boolean;
  onClose: () => void;
}

export default function CalendarSubscriptionDialog({
  open,
  onClose,
}: CalendarSubscriptionDialogProps) {
  const swipe = useSwipeDismiss({ open, onClose });
  const { t } = useI18n();

  return (
    <Dialog open={open} onClose={onClose} className="relative z-[70]">
      <DialogBackdrop className="fixed inset-0 bg-black/50 backdrop-blur-[1px]" />
      <div className="fixed inset-0 flex items-end justify-center sm:items-center sm:p-4">
        <DialogPanel {...swipe} className="flex max-h-[calc(100dvh-0.5rem)] w-full flex-col overflow-hidden rounded-t-radius-lg border border-border-subtle bg-surface-overlay shadow-xl sm:max-w-lg sm:rounded-radius-lg">
          <div className="flex h-12 shrink-0 items-center justify-between border-b border-border-subtle px-4">
            <DialogTitle className="truncate text-sm font-medium text-text-secondary">
              {t("Calendar Subscription")}
            </DialogTitle>
            <button
              type="button"
              onClick={onClose}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-radius-md text-text-tertiary hover:bg-subtle hover:text-text-secondary"
              aria-label={t("Close")}
            >
              <XMarkIcon className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
          <div className="overflow-y-auto p-4">
            <CalendarSubscription />
          </div>
        </DialogPanel>
      </div>
    </Dialog>
  );
}
