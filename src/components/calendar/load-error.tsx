import useI18n from "@/lib/notes/hooks/use-i18n";

interface LoadErrorProps {
  message: string;
  onRetry: () => void;
  className?: string;
  buttonClassName?: string;
}

export default function LoadError({ message, onRetry, className = "px-3", buttonClassName = "min-h-9" }: LoadErrorProps) {
  const { t } = useI18n();
  return (
    <div role="alert" className={`flex items-center justify-between gap-2 rounded-radius-md border border-error-500/20 bg-error-500/10 py-2 ${className}`}>
      <span className="text-xs text-error-700 dark:text-error-300">{message}</span>
      <button
        type="button"
        onClick={onRetry}
        className={`rounded-radius-sm px-2 text-xs font-medium text-text-secondary hover:bg-subtle ${buttonClassName}`}
      >
        {t("Try again")}
      </button>
    </div>
  );
}
