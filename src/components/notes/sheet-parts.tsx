"use client";

import type { ComponentProps, ReactNode } from "react";
import { DocumentTextIcon } from "@heroicons/react/24/outline";
import useI18n from "@/lib/notes/hooks/use-i18n";

/** one row of a phone sheet: an icon, a label and the thing it does */
export function SheetAction({
  icon: Icon,
  iconClass = "",
  danger = false,
  children,
  ...button
}: Omit<ComponentProps<"button">, "className"> & {
  icon: typeof DocumentTextIcon;
  iconClass?: string;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      className={`flex min-h-12 w-full items-center gap-3 rounded-radius-xl px-3 py-3 text-left text-base hover:bg-subtle disabled:opacity-50 ${
        danger ? "text-error-700 dark:text-error-300" : "text-text-secondary"
      }`}
      {...button}
    >
      <Icon className={`h-5 w-5 ${iconClass}`} aria-hidden="true" />
      {children}
    </button>
  );
}

/** Cancel beside the main button. without onConfirm the main button submits the form around it */
export function SheetButtons({
  label,
  busy,
  disabled = busy,
  danger = false,
  onCancel,
  onConfirm,
}: {
  label: string;
  busy: boolean;
  disabled?: boolean;
  danger?: boolean;
  onCancel: () => void;
  onConfirm?: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="flex justify-end gap-2">
      <button type="button" className="min-h-11 rounded-radius-xl px-4 hover:bg-subtle" disabled={busy} onClick={onCancel}>
        {t("Cancel")}
      </button>
      <button
        type={onConfirm ? "button" : "submit"}
        className={`min-h-11 rounded-radius-xl font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${
          danger ? "bg-error-600 px-4 text-text-on-primary" : "bg-action px-5 text-on-action hover:bg-action-hover"
        }`}
        disabled={disabled}
        onClick={onConfirm}
      >
        {label}
      </button>
    </div>
  );
}

/** the form behind New note, New folder and Rename */
export function SheetNameForm({
  name,
  onChange,
  onSubmit,
  label,
  busy,
  onCancel,
  children,
}: {
  name: string;
  onChange: (name: string) => void;
  onSubmit: () => void;
  label: string;
  busy: boolean;
  onCancel: () => void;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <form
      className="space-y-4 p-2"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <label className="block text-sm font-medium">
        {t("Name")}
        <input
          autoFocus
          required
          maxLength={255}
          value={name}
          onChange={(event) => onChange(event.target.value)}
          className="mt-2 min-h-12 w-full rounded-radius-xl border border-border bg-background px-3 text-base outline-none focus:border-accent focus:ring-2 focus:ring-accent/20"
        />
      </label>
      {children}
      <SheetButtons label={label} busy={busy} disabled={busy || !name.trim()} onCancel={onCancel} />
    </form>
  );
}
