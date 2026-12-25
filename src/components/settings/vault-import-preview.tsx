"use client";

import useI18n from "@/lib/notes/hooks/use-i18n";
import { cn, saveBtnClass, secondaryBtnClass } from "./settings-utils";

export interface PreviewFile {
  title: string;
  action: "add" | "skip";
  changed: boolean;
  folders: string[];
}

// a 50,000 file vault would freeze the page
const SHOWN = 500;

export default function VaultImportPreview({ files, busy, onImport, onCancel }: {
  files: PreviewFile[];
  busy: boolean;
  onImport: () => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const adding = files.filter((file) => file.action === "add");
  const here = files.filter((file) => file.action === "skip");
  const shown = [...adding, ...here].slice(0, SHOWN);

  return (
    <div className="mb-4 rounded-radius-md border border-border-subtle p-4" role="status">
      <p className="text-sm font-medium text-text">
        {adding.length > 0
          ? t("{count} to add, {skipped} already here", { count: adding.length, skipped: here.length })
          : t("Nothing new to add. Every file is already here.")}
      </p>
      {adding.length > 0 && (
        <p className="mt-1 text-xs text-text-tertiary">{t("Nothing is added until you press Import.")}</p>
      )}
      <ul className="mt-3 max-h-72 divide-y divide-border-subtle overflow-y-auto" tabIndex={0} aria-label={t("Import Notes")}>
        {shown.map((file, index) => (
          <li key={index} className="py-2 text-sm">
            <span className={cn("block break-words", file.action === "add" ? "text-text" : "text-text-tertiary")}>
              {file.title}
            </span>
            <span className="block break-words text-xs text-text-tertiary">
              {file.action === "skip"
                ? t("Already here")
                : file.folders.join(" / ") || t("Top level")}
              {file.changed && ` · ${t("Changed since last time, so the old one stays too")}`}
            </span>
          </li>
        ))}
        {files.length > SHOWN && (
          <li className="py-2 text-xs text-text-tertiary">{t("And {count} more", { count: files.length - SHOWN })}</li>
        )}
      </ul>
      <div className="mt-4 flex flex-wrap gap-3">
        {adding.length > 0 && (
          <button type="button" disabled={busy} onClick={onImport} className={saveBtnClass}>
            {t("Import")}
          </button>
        )}
        <button type="button" disabled={busy} onClick={onCancel} className={secondaryBtnClass}>
          {adding.length > 0 ? t("Cancel") : t("Close")}
        </button>
      </div>
    </div>
  );
}
