"use client";

import { type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import clsx from "clsx";
import { MagnifyingGlassIcon, SparklesIcon } from "@heroicons/react/24/outline";
import useGlobalSearchStore from "@/lib/global-search/state";
import useI18n from "@/lib/notes/hooks/use-i18n";
import { useNativeAppBridge } from "@/lib/native-app";

interface MobileAppHeaderProps {
  title: ReactNode;
  subtitle?: ReactNode;
  leading?: ReactNode;
  actions?: ReactNode;
  className?: string;
}

export default function MobileAppHeader({
  title,
  subtitle,
  leading,
  actions,
  className,
}: MobileAppHeaderProps) {
  const nativeApp = !!useNativeAppBridge();
  const { t } = useI18n();
  const onChat = usePathname()?.startsWith("/chat");
  return (
    <header
      className={clsx(
        "flex min-h-14 shrink-0 items-center gap-2 border-b border-border-subtle bg-surface px-4 py-1.5 lg:hidden",
        // the android app already pads below the status bar natively
        !nativeApp && "pt-[max(0.375rem,env(safe-area-inset-top))]",
        className,
      )}
    >
      {leading}
      <div className="min-w-[8ch] flex-1">
        <h1 className="truncate text-xl font-semibold leading-tight tracking-tight text-text">
          {title}
        </h1>
        {subtitle && (
          <p className="truncate text-xs leading-snug text-text-tertiary">{subtitle}</p>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          onClick={() => useGlobalSearchStore.getState().open()}
          aria-label={t("Search OghmaNotes")}
          className="flex h-11 w-11 items-center justify-center rounded-radius-md text-text-secondary hover:bg-subtle hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
        >
          <MagnifyingGlassIcon className="h-[22px] w-[22px]" aria-hidden="true" />
        </button>
        {!onChat && (
          <Link
            href="/chat"
            aria-label={t("AI Chat")}
            className="flex h-11 min-w-11 flex-col items-center justify-center gap-0.5 rounded-radius-md px-1 text-text-secondary hover:bg-subtle hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
          >
            <SparklesIcon className="h-5 w-5" aria-hidden="true" />
            <span aria-hidden="true" className="text-xs font-semibold leading-none">{t("AI")}</span>
          </Link>
        )}
        {actions}
      </div>
    </header>
  );
}
