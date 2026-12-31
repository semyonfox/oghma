"use client";

import useI18n from "@/lib/notes/hooks/use-i18n";

export default function NoReadableText({ pdf = false }: { pdf?: boolean }) {
  const { t } = useI18n();
  return (
    <div role="status" className="space-y-1 border-b border-border-subtle bg-background px-4 py-3 text-xs text-text-secondary">
      <p className="font-medium">{t("No readable text was found, so search and AI can't use this file.")}</p>
      <p>{pdf
        ? t("For a scan, use OCR to make a searchable PDF, then upload it again. You can still read the original here.")
        : t("Save it as a PDF with selectable text and upload that, or copy its text into a note. You can still download the original.")}</p>
    </div>
  );
}
