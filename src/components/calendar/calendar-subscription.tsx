"use client";

import { useEffect, useState } from "react";
import { ArrowPathIcon, CheckIcon, ClipboardDocumentIcon } from "@heroicons/react/24/outline";
import { toast } from "sonner";
import { z } from "zod";
import { IconSwap } from "@/components/icon-swap";
import { cn, errorTextClass, secondaryBtnClass } from "@/components/settings/settings-utils";
import { buildGoogleCalendarSubscriptionUrl } from "@/lib/calendar/subscription-url";
import { copyText } from "@/lib/clipboard";
import useI18n from "@/lib/notes/hooks/use-i18n";

const tokenSchema = z.object({ token: z.string().min(1) });

async function fetchCalendarToken(method: "GET" | "POST") {
  const response = await fetch("/api/calendar/token", { method });
  if (!response.ok) throw new Error();
  return tokenSchema.parse(await response.json()).token;
}

export default function CalendarSubscription() {
  const { t } = useI18n();
  const [calendarToken, setCalendarToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [regenerating, setRegenerating] = useState(false);
  const [copied, setCopied] = useState(false);
  const [blocksOnly, setBlocksOnly] = useState(false);

  useEffect(() => {
    let active = true;
    fetchCalendarToken("GET")
      .catch(() => null)
      .then((token) => {
        if (!active) return;
        setCalendarToken(token);
        setLoading(false);
      });
    return () => { active = false; };
  }, []);

  async function handleRegenerateToken() {
    if (!confirm(t("This will invalidate your current subscription URL. Any calendar apps using the old URL will stop syncing. Continue?"))) return;
    setRegenerating(true);
    const run = async () => {
      setCalendarToken(await fetchCalendarToken("POST"));
      setCopied(false);
      toast.success(t("Calendar subscription URL regenerated"));
    };
    await run()
      .catch(() => {
        toast.error(t("Failed to regenerate token"));
      })
      .finally(() => {
        setRegenerating(false);
      });
  }

  const calendarUrl = calendarToken && typeof window !== "undefined"
    ? `${window.location.origin}/api/calendar/ical/${calendarToken}${blocksOnly ? "?only=blocks" : ""}`
    : null;

  function handleAddToGoogleCalendar() {
    if (!calendarUrl) return;
    window.open(buildGoogleCalendarSubscriptionUrl(calendarUrl), "_blank", "noopener,noreferrer");
  }

  function handleCopyCalendarUrl() {
    if (!calendarUrl) return;
    setCopied(true);
    void copyText(calendarUrl).then((ok) => {
      if (ok) {
        window.setTimeout(() => setCopied(false), 1500);
        return;
      }
      setCopied(false);
      toast.error(t("Failed to copy URL"));
    });
  }

  return (
    <>
      <p className="mb-3 max-w-[70ch] text-xs leading-normal text-text-tertiary">
        {t("Subscribe to your assignments and study blocks in Google Calendar, Apple Calendar, Outlook, or any app that supports iCal feeds.")}
      </p>

      {calendarToken && (
        <label className="mb-2 flex min-h-11 cursor-pointer items-center gap-2 text-sm text-text lg:min-h-9">
          <input
            type="checkbox"
            className="size-4 shrink-0 accent-accent"
            checked={blocksOnly}
            onChange={(event) => {
              setBlocksOnly(event.target.checked);
              setCopied(false);
            }}
          />
          {t("Study blocks only")}
        </label>
      )}
      {loading ? (
        <p className="text-sm text-text-tertiary">{t("Loading...")}</p>
      ) : calendarToken ? (
        <div className="flex gap-2 max-lg:[&_button]:min-h-11">
          <input
            readOnly
            aria-label={t("Calendar Subscription")}
            value={calendarUrl ?? ""}
            onFocus={(event) => event.currentTarget.select()}
            className="block min-h-11 min-w-0 flex-1 truncate rounded-radius-md border border-border bg-subtle px-3 py-2 font-mono text-xs text-text-secondary focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent lg:min-h-9"
          />
          <button
            type="button"
            onClick={handleCopyCalendarUrl}
            disabled={regenerating}
            className={cn(secondaryBtnClass, "shrink-0")}
            title={t("Copy URL")}
          >
            <IconSwap
              swapped={copied}
              from={<ClipboardDocumentIcon className="h-4 w-4 text-text-tertiary" />}
              to={<CheckIcon className="h-4 w-4 text-success-700 dark:text-success-400" />}
            />
            {copied ? t("Copied") : t("Copy URL")}
          </button>
        </div>
      ) : (
        <p className={`text-sm ${errorTextClass}`}>{t("Failed to load subscription URL")}</p>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2 max-lg:[&_button]:min-h-11">
        <button
          type="button"
          onClick={handleAddToGoogleCalendar}
          disabled={!calendarUrl || regenerating}
          className={cn(secondaryBtnClass, !calendarUrl ? "opacity-50 cursor-not-allowed" : "")}
        >
          {t("Add to Google Calendar")}
        </button>
        {calendarToken && (
          <button
            type="button"
            onClick={handleRegenerateToken}
            disabled={regenerating}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-radius-md px-2.5 text-sm text-text-tertiary transition-colors hover:bg-subtle hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50 sm:min-h-9"
          >
            <ArrowPathIcon className={`h-4 w-4 ${regenerating ? "animate-spin" : ""}`} aria-hidden="true" />
            {t("Regenerate URL")}
          </button>
        )}
      </div>
      <p className="mt-3 max-w-[70ch] text-xs leading-normal text-text-tertiary">
        {t("Add it to Google Calendar from a computer browser and it shows on your phone too. Google can take a day to pick up changes.")}
      </p>
    </>
  );
}
