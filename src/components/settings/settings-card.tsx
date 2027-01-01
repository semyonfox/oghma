import type { ReactNode } from "react";
import useI18n from "@/lib/notes/hooks/use-i18n";
import type { SettingsSectionId } from "@/lib/settings/sections";
import { cn, saveBtnClass, unsavedChipClass } from "./settings-utils";

type SettingsCardProps = {
  id: SettingsSectionId;
  title: ReactNode;
  description?: ReactNode;
  /** Right side of the header row, e.g. a header action. */
  aside?: ReactNode;
  unsaved?: boolean;
  tone?: "default" | "danger";
  children?: ReactNode;
};

/**
 * Atlas settings section: a hairline card with a header row (title plus a
 * tertiary description) and a body. Keeps the section id for in-page nav.
 */
export function SettingsCard({
  id,
  title,
  description,
  aside,
  unsaved,
  tone = "default",
  children,
}: SettingsCardProps) {
  const { t } = useI18n();
  const danger = tone === "danger";
  return (
    <section
      id={id}
      className={cn(
        "scroll-mt-6 overflow-hidden rounded-radius-xl border bg-surface",
        danger ? "border-error-500/35" : "border-border",
      )}
    >
      <header
        className={cn(
          "flex flex-wrap items-start justify-between gap-3 px-4 py-4 sm:px-6",
          children ? "border-b border-border-subtle" : "",
        )}
      >
        <div className="min-w-0 flex-1 basis-52">
          <h2
            className={cn(
              "flex flex-wrap items-center gap-2 text-base/6 font-semibold",
              danger ? "text-error-700 dark:text-error-400" : "text-text",
            )}
          >
            {title}
          </h2>
          {description && (
            <p className="mt-0.5 text-sm text-text-tertiary">{description}</p>
          )}
        </div>
        {(aside || unsaved) && (
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {aside}
            {unsaved && <span className={unsavedChipClass} role="status">{t("Unsaved")}</span>}
          </div>
        )}
      </header>
      {children}
    </section>
  );
}

export function SettingsCardBody({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return <div className={cn("px-4 py-5 sm:px-6", className)}>{children}</div>;
}

/** Footer row for Save/Cancel; buttons share the width on mobile. */
export function SettingsCardFooter({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-center gap-3 border-t border-border-subtle bg-subtle px-4 py-3 *:flex-1 sm:justify-end sm:px-6 sm:*:flex-none">
      {children}
    </div>
  );
}

export function SaveFooter({ saving, disabled }: { saving: boolean; disabled: boolean }) {
  const { t } = useI18n();
  return (
    <SettingsCardFooter>
      <button type="submit" disabled={disabled} className={saveBtnClass}>
        {saving ? t("Saving...") : t("Save changes")}
      </button>
    </SettingsCardFooter>
  );
}
