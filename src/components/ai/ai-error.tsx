"use client";

import { useState } from "react";
import { toast } from "sonner";
import useI18n from "@/lib/notes/hooks/use-i18n";
import type { Translate } from "@/lib/i18n/translate";
import { parsePersonalAiMessage, PLATFORM_AI } from "@/lib/personal-ai";

export function translateAiError(t: Translate, message: string): string {
  const personal = parsePersonalAiMessage(message);
  return personal ? t(personal.template, { service: personal.service }) : t(message);
}

async function switchToPlatformAi(): Promise<boolean> {
  const response = await fetch("/api/settings/ai-keys", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ active: PLATFORM_AI }),
  }).catch(() => null);
  return response?.ok ?? false;
}

/** an error's text, plus the way back to OghmaNotes AI when a personal key caused it */
export function AiError({ message }: { message: string }) {
  const { t } = useI18n();
  const [state, setState] = useState<"idle" | "switching" | "switched" | "failed">("idle");

  if (state === "switched") return <span role="status">{t("Now using OghmaNotes AI. Try again.")}</span>;
  return (
    <>
      {translateAiError(t, message)}
      {parsePersonalAiMessage(message) && (
        <>
          {" "}
          <button
            type="button"
            disabled={state === "switching"}
            onClick={() => {
              setState("switching");
              void switchToPlatformAi().then((ok) => setState(ok ? "switched" : "failed"));
            }}
            className="-my-2 inline-block py-2 font-medium text-accent underline hover:text-accent-hover disabled:opacity-50"
          >
            {t("Use OghmaNotes AI")}
          </button>
          {state === "failed" && <span> {t("Could not switch. Try again.")}</span>}
        </>
      )}
    </>
  );
}

export function toastAiError(t: Translate, message: string) {
  toast.error(translateAiError(t, message), parsePersonalAiMessage(message) ? {
    duration: 10_000,
    action: {
      label: t("Use OghmaNotes AI"),
      onClick: () => void switchToPlatformAi().then((ok) =>
        ok ? toast.success(t("Now using OghmaNotes AI. Try again.")) : toast.error(t("Could not switch. Try again.")),
      ),
    },
  } : undefined);
}
