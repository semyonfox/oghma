"use client";

import { useState } from "react";
import { ArrowDownTrayIcon } from "@heroicons/react/24/outline";
import { toast } from "sonner";
import useI18n from "@/lib/notes/hooks/use-i18n";

export default function AnkiExportButton({
  scope,
  iconOnly = false,
}: {
  scope: { noteId: string } | { courseId: string };
  iconOnly?: boolean;
}) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const label = t(busy ? "cards.anki.exporting" : "cards.anki.export");

  const download = () => {
    setBusy(true);
    void fetch(`/api/quiz/cards/anki?${new URLSearchParams(scope)}`)
      .then(async (response) => {
        if (response.status === 413) return void toast.error(t("cards.anki.export_large"));
        if (response.status === 404) return void toast.error(t("cards.anki.empty"));
        if (!response.ok) throw new Error("Export failed");
        const url = URL.createObjectURL(await response.blob());
        const link = document.createElement("a");
        link.href = url;
        link.download = /filename="([^"]+)"/.exec(response.headers.get("content-disposition") ?? "")?.[1] ?? "oghmanotes.apkg";
        link.click();
        // allow the browser to start reading the download before releasing it
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      })
      .catch(() => toast.error(t("cards.anki.export_error")))
      .finally(() => setBusy(false));
  };

  return (
    <button
      type="button"
      onClick={download}
      disabled={busy}
      aria-label={label}
      title={iconOnly ? label : undefined}
      className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-radius-md px-2 text-sm text-text-secondary hover:bg-subtle focus-visible:outline-accent disabled:opacity-50"
    >
      <ArrowDownTrayIcon className="size-4 shrink-0" aria-hidden="true" />
      {iconOnly ? null : label}
    </button>
  );
}
