"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowDownTrayIcon, ClockIcon, Cog6ToothIcon, MagnifyingGlassIcon } from "@heroicons/react/24/outline";
import BrandLogo from "@/components/brand-logo";
import CanvasImportIndicator from "@/components/canvas/canvas-import-indicator";
import useI18n from "@/lib/notes/hooks/use-i18n";
import usePomodoroStore from "@/lib/notes/state/pomodoro";
import { postNativeOfflineOpen } from "@/lib/native-app";
import { NAV_GROUPS, SETTINGS_ITEM, type NavItem } from "./nav-items";
import useMenuHeadings from "./use-menu-headings";
import useSidebarSummary from "./use-sidebar-summary";

interface SidebarNavigationProps {
  activeSection: NavItem["section"];
  homeHref: string;
  onNavClick: (item: NavItem) => void;
  onSearchClick: () => void;
  onFocusClick: () => void;
  focusActive: boolean;
  focusStarting: boolean;
  focusTitle: string;
  offlineAvailable: boolean;
  children?: ReactNode;
}

const ROW =
  "flex h-9 w-full items-center gap-2.5 rounded-radius-md px-2.5 text-left text-[15px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50";
const ROW_ACTIVE = "atlas-raised font-medium text-text";
const ROW_IDLE = "text-text-secondary hover:bg-subtle hover:text-text";

function formatClock(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

// desktop shell from the Atlas mockups: labelled nav, the page's own section,
// then the signed-in account with Canvas import status beside it
export default function SidebarNavigation({
  activeSection,
  homeHref,
  onNavClick,
  onSearchClick,
  onFocusClick,
  focusActive,
  focusStarting,
  focusTitle,
  offlineAvailable,
  children,
}: SidebarNavigationProps) {
  const { t } = useI18n();
  const secondsRemaining = usePomodoroStore((state) => state.secondsRemaining);
  const { name, email, avatarUrl, dueCount } = useSidebarSummary();
  const accountLabel = name || email;
  const headings = useMenuHeadings();
  const settingsActive = activeSection === "settings";

  return (
    <div
      className="flex h-full w-full min-w-0 flex-col gap-4 bg-sidebar px-3 pb-3 pt-4"
    >
      <Link
        href={homeHref}
        className="desktop-navigation-rail flex items-center gap-2.5 rounded-radius-md px-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
      >
        <BrandLogo size={26} className="h-[26px] w-[26px]" />
        <span className="font-serif text-[17px] font-bold text-text">{t("OghmaNotes")}</span>
      </Link>

      <nav aria-label={t("Main navigation")} className="desktop-navigation-rail flex flex-col gap-0.5">
        <button
          type="button"
          onClick={onSearchClick}
          className="mb-1.5 flex h-9 w-full items-center gap-2.5 rounded-radius-md border border-border-strong bg-input px-2.5 text-left text-[15px] text-text-tertiary transition-colors hover:border-accent/50 hover:text-text-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
        >
          <MagnifyingGlassIcon className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">{t("Search")}</span>
          <kbd aria-hidden="true" className="inline-flex items-center gap-0.5 rounded-[5px] border border-border px-1.5 font-mono text-[11px] text-text-tertiary">
            <span>⌘</span>
            <span>K</span>
          </kbd>
        </button>
        {NAV_GROUPS.map((group, index) => (
          <div
            key={group.id}
            role={headings ? "group" : undefined}
            aria-labelledby={headings ? `menu-group-${group.id}` : undefined}
            className={`flex flex-col gap-0.5 ${index > 0 || headings ? "mt-2.5" : ""}`}
          >
            {headings && (
              <span id={`menu-group-${group.id}`} className="px-2.5 pb-0.5 text-xs font-semibold text-text-tertiary">
                {t(group.labelKey)}
              </span>
            )}
            {group.items.map((item) => {
              const Icon = item.icon;
              const isActive = activeSection === item.section;
              return (
                <Link
                  key={item.id}
                  href={item.href}
                  onClick={() => onNavClick(item)}
                  aria-current={isActive ? "page" : undefined}
                  className={`${ROW} ${isActive ? ROW_ACTIVE : ROW_IDLE}`}
                >
                  <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate">{t(item.labelKey)}</span>
                  {item.section === "quiz" && dueCount !== null && dueCount > 0 && (
                    <span className="rounded-full bg-accent-soft px-2 text-xs font-semibold text-accent-soft-text">
                      {t("{count} due", { count: dueCount })}
                    </span>
                  )}
                </Link>
              );
            })}
            {group.id === "plan" && (
              <button
                type="button"
                onClick={onFocusClick}
                disabled={focusActive || focusStarting}
                aria-pressed={focusActive}
                aria-busy={focusStarting}
                title={focusStarting ? t("Loading...") : focusTitle}
                className={`${ROW} ${focusActive ? ROW_ACTIVE : ROW_IDLE}`}
              >
                <ClockIcon className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate text-left">{t("Focus")}</span>
                {focusActive && (
                  <span className="font-mono text-[11px] tabular-nums text-text-tertiary">
                    {formatClock(secondsRemaining)}
                  </span>
                )}
              </button>
            )}
          </div>
        ))}
      </nav>

      <div className="flex min-h-0 flex-1 flex-col">{children}</div>

      <div className="desktop-navigation-rail flex flex-col gap-2">
        {offlineAvailable && (
          <button
            type="button"
            onClick={() => postNativeOfflineOpen()}
            className={`${ROW} ${ROW_IDLE} text-sm`}
          >
            <ArrowDownTrayIcon className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
            <span>{t("Offline notes")}</span>
          </button>
        )}
        <div className="flex items-center gap-1">
          <Link
            href={SETTINGS_ITEM.href}
            onClick={() => onNavClick(SETTINGS_ITEM)}
            aria-current={settingsActive ? "page" : undefined}
            className={`flex min-w-0 flex-1 items-center gap-2.5 rounded-radius-lg px-2 py-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 ${settingsActive ? "atlas-raised" : "hover:bg-subtle"}`}
          >
            {avatarUrl ? (
              <img src={avatarUrl} alt="" className="h-8 w-8 shrink-0 rounded-full object-cover" />
            ) : (
              <span aria-hidden="true" className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-action text-sm font-semibold text-on-action">
                {(accountLabel ?? "?").charAt(0).toUpperCase()}
              </span>
            )}
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-sm font-semibold text-text">{accountLabel ?? t("Settings")}</span>
              {name && email && <span className="truncate text-xs text-text-tertiary">{email}</span>}
            </span>
            {accountLabel && <span className="sr-only">{t("Settings")}</span>}
            <Cog6ToothIcon className="h-[18px] w-[18px] shrink-0 text-text-tertiary" aria-hidden="true" />
          </Link>
          {/* import status is an icon beside the account so a finished import doesn't hold a whole row */}
          <CanvasImportIndicator hideWhenIdle />
        </div>
      </div>
    </div>
  );
}
