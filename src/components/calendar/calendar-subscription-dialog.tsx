"use client";

import CalendarDialog from "@/components/calendar/calendar-dialog";
import CalendarSubscription from "@/components/calendar/calendar-subscription";
import useI18n from "@/lib/notes/hooks/use-i18n";

interface CalendarSubscriptionDialogProps {
  open: boolean;
  onClose: () => void;
}

export default function CalendarSubscriptionDialog({
  open,
  onClose,
}: CalendarSubscriptionDialogProps) {
  const { t } = useI18n();

  return (
    <CalendarDialog open={open} onClose={onClose} title={t("Calendar Subscription")}>
      <div className="overflow-y-auto p-4">
        <CalendarSubscription />
      </div>
    </CalendarDialog>
  );
}
