import type { ComponentProps, ReactNode } from "react";

const controlClass =
  "min-h-11 w-full min-w-0 rounded-radius-md border border-border-subtle bg-surface px-2.5 py-2 text-text-secondary focus:border-accent/50 focus:outline-none focus:ring-1 focus:ring-accent/50";
export const inputClass = `${controlClass} text-base lg:text-sm`;
export const smallInputClass = `${controlClass} text-sm placeholder:text-text-tertiary`;
export const labelClass = "mb-1 block text-xs uppercase tracking-wider text-text-tertiary";
export const submitClass =
  "min-h-11 rounded-radius-md bg-action px-4 text-sm font-medium text-on-action hover:bg-action-hover disabled:opacity-50";

export const dialogBody = {
  className: "obsidian-scrollbar min-h-0 space-y-3 overflow-y-auto p-4",
  style: { paddingBottom: "max(1rem, var(--safe-bottom))" },
};

interface FormFieldProps extends Omit<ComponentProps<"input">, "onChange"> {
  label: string;
  onChange?: (value: string) => void;
  labelClassName?: string;
  wrapperClassName?: string;
  children?: ReactNode;
}

export default function FormField({
  label,
  onChange,
  labelClassName = labelClass,
  wrapperClassName = "",
  children,
  ...input
}: FormFieldProps) {
  return (
    <label className={`block min-w-0 ${wrapperClassName}`}>
      <span className={labelClassName}>{label}</span>
      {children ?? (
        <input className={inputClass} onChange={onChange && ((event) => onChange(event.target.value))} {...input} />
      )}
    </label>
  );
}

export function FormError({ children }: { children: ReactNode }) {
  return (
    <p
      role="alert"
      className="rounded-radius-md border border-error-500/30 bg-error-500/10 px-3 py-2 text-xs text-error-700 dark:text-error-300"
    >
      {children}
    </p>
  );
}
