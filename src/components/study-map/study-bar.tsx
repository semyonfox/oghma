"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import clsx from "clsx";
import { SparklesIcon } from "@heroicons/react/24/outline";
import useI18n from "@/lib/notes/hooks/use-i18n";
import { useNativeAppBridge } from "@/lib/native-app";

type Slot = "status" | "tools" | "menu";
const SlotContext = createContext<Record<Slot, HTMLElement | null>>({
  status: null,
  tools: null,
  menu: null,
});

/** puts board controls in the bar, which outlives the board when the module changes */
export function InStudyBar({ slot, children }: { slot: Slot; children: ReactNode }) {
  const target = useContext(SlotContext)[slot];
  return target && createPortal(children, target);
}

/** the study map's one bar, at every width, with the page under it */
export function StudyBarFrame({ lead, children }: { lead?: ReactNode; children: ReactNode }) {
  const { t } = useI18n();
  const nativeApp = !!useNativeAppBridge();
  const [status, setStatus] = useState<HTMLElement | null>(null);
  const [tools, setTools] = useState<HTMLElement | null>(null);
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  return (
    <SlotContext value={{ status, tools, menu }}>
      <div className="flex h-full min-h-0 flex-col">
        <header
          className={clsx(
            "glass-panel max-lg:bg-surface! relative z-40 flex min-h-14 shrink-0 items-center gap-1 border-b border-border-subtle px-4 xl:gap-3 xl:px-5",
            // the android app already pads below the status bar natively
            !nativeApp && "pt-[env(safe-area-inset-top)]",
          )}
        >
          <h1
            className={clsx(
              "shrink-0 text-xl font-semibold tracking-tight text-text lg:font-serif lg:font-bold",
              lead && "max-xl:sr-only",
            )}
          >
            {t("Study map")}
          </h1>
          <div className="flex min-w-0 flex-1 max-xl:flex-col max-xl:items-start xl:items-center xl:gap-2">
            {lead}
            <div ref={setStatus} className="max-w-full shrink-0 truncate text-xs leading-4" />
          </div>
          <div ref={setTools} className="flex shrink-0 items-center gap-1" />
          <Link
            href="/chat"
            aria-label={t("AI Chat")}
            className="flex h-11 min-w-11 shrink-0 flex-col items-center justify-center gap-0.5 rounded-radius-md px-1 text-text-secondary hover:bg-subtle hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 lg:hidden"
          >
            <SparklesIcon className="h-5 w-5" aria-hidden="true" />
            <span aria-hidden="true" className="text-xs font-semibold leading-none">{t("AI")}</span>
          </Link>
          <div ref={setMenu} className="relative shrink-0" />
        </header>
        <div className="relative min-h-0 flex-1">{children}</div>
      </div>
    </SlotContext>
  );
}
