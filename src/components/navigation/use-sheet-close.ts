"use client";

import useI18n from "@/lib/notes/hooks/use-i18n";

export default function useSheetClose({
  onClose,
  dirty = false,
  disabled = false,
}: {
  onClose: () => void;
  dirty?: boolean;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  return () => {
    if (disabled) return;
    if (dirty && !window.confirm(t("Discard unsaved changes?"))) return;
    onClose();
  };
}
