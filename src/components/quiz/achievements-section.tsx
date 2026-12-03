"use client";

import { CheckIcon, TrophyIcon } from "@heroicons/react/24/outline";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { toast } from "sonner";
import { achievementsById, type AchievementDefinition } from "@/lib/achievements/definitions";
import { achievementDashboardSchema, type AchievementDashboard } from "@/lib/achievements/dashboard-schema";
import useI18n from "@/lib/notes/hooks/use-i18n";
import { browserTimeZone } from "@/lib/quiz/time-zone";
import { isRtlLocale } from "@/locales";

type LoadState =
  | { kind: "loading" }
  | { kind: "failed" }
  | { kind: "ready"; dashboard: AchievementDashboard };

export default function AchievementsSection() {
  const { t, activeLocale } = useI18n();
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const startedAttempt = useRef(-1);
  const rtl = isRtlLocale(activeLocale);
  const numbers = new Intl.NumberFormat(activeLocale);
  const nameFor = ({ nameKey, threshold }: AchievementDefinition) =>
    t(nameKey, { count: numbers.format(threshold) });

  const load = useEffectEvent(async () => {
    try {
      const response = await fetch("/api/quiz/achievements", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ timeZone: browserTimeZone() }),
      });
      if (!response.ok) {
        setState({ kind: "failed" });
        return;
      }
      const dashboard = achievementDashboardSchema.parse(await response.json());
      setState({ kind: "ready", dashboard });

      const names = dashboard.newlyEarned.flatMap((id) => {
        const definition = achievementsById.get(id);
        return definition ? [nameFor(definition)] : [];
      });
      if (names.length > 0) {
        const message = names.length === 1
          ? t("achievements.unlocked", { name: names[0] })
          : t("achievements.unlocked_many", { count: numbers.format(names.length) });
        // centre the toast inside Sonner's viewport on narrow RTL screens
        toast.success(message, { style: rtl ? { left: 0, right: "auto" } : undefined });
      }
    } catch {
      setState({ kind: "failed" });
    }
  });

  useEffect(() => {
    if (startedAttempt.current === attempt) return;
    startedAttempt.current = attempt;
    void load();
  }, [attempt]);

  return (
    <section
      aria-labelledby="achievement-title"
      dir={rtl ? "rtl" : "ltr"}
      className="mt-6 rounded-radius-xl border border-border bg-surface p-4 sm:p-5"
    >
      <h2 id="achievement-title" className="flex items-center gap-2 text-base font-semibold">
        <TrophyIcon aria-hidden="true" className="size-5 shrink-0 text-text-secondary" />
        {t("achievements.title")}
      </h2>
      {state.kind === "loading" && (
        <p role="status" className="mt-3 text-sm text-text-secondary">{t("Loading...")}</p>
      )}
      {state.kind === "failed" && (
        <div className="mt-2 flex flex-wrap items-center gap-x-3">
          <p role="status" className="text-sm text-text-secondary">{t("achievements.load_failed")}</p>
          <button
            type="button"
            onClick={() => {
              setState({ kind: "loading" });
              setAttempt((previous) => previous + 1);
            }}
            className="min-h-11 rounded-radius-md px-2 text-sm font-medium text-text underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-accent"
          >
            {t("Retry")}
          </button>
        </div>
      )}
      {state.kind === "ready" && (
        <>
          {state.dashboard.earned.length > 0 && (
            <ul aria-label={t("achievements.earned")} className="mt-3 flex flex-wrap gap-2">
              {state.dashboard.earned.map((id) => {
                const definition = achievementsById.get(id);
                return definition && (
                  <li key={id} className="flex items-center gap-1.5 rounded-radius-md bg-surface-elevated px-2.5 py-1 text-xs font-medium">
                    <CheckIcon aria-hidden="true" className="size-4 shrink-0 text-secondary-600 dark:text-secondary-400" />
                    {nameFor(definition)}
                  </li>
                );
              })}
            </ul>
          )}
          {state.dashboard.next.length > 0 && (
            <>
              <h3 className="mt-4 text-xs font-medium text-text-secondary">{t("achievements.next")}</h3>
              <ul className="mt-2 grid gap-x-6 gap-y-3 sm:grid-cols-2">
                {state.dashboard.next.map(({ id, count }) => {
                  const definition = achievementsById.get(id);
                  if (!definition) return null;
                  const name = nameFor(definition);
                  return (
                    <li key={id}>
                      <div className="flex items-baseline justify-between gap-2 text-sm">
                        <span>{name}</span>
                        <span aria-hidden="true" dir="ltr" className="shrink-0 text-xs tabular-nums text-text-secondary">
                          {numbers.format(count)} / {numbers.format(definition.threshold)}
                        </span>
                      </div>
                      <progress
                        aria-label={name}
                        value={count}
                        max={definition.threshold}
                        className="mt-1.5 block h-1.5 w-full overflow-hidden rounded-full bg-surface-elevated [&::-moz-progress-bar]:bg-accent [&::-webkit-progress-bar]:bg-surface-elevated [&::-webkit-progress-value]:bg-accent"
                      />
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </>
      )}
    </section>
  );
}
