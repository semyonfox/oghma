"use client";

import { settingRow } from "@/lib/settings/sections";
import { type FormEvent, useEffect, useRef, useState } from "react";
import type { z } from "zod";
import useI18n from "@/lib/notes/hooks/use-i18n";
import { isOpenRouterKeyErrorMessage, openRouterKeyErrors, openRouterKeyStatusSchema } from "@/lib/openrouter-key-status";
import { dangerOutlineBtnClass, inputClass, saveBtnClass, secondaryBtnClass } from "./settings-utils";

type KeyStatus = z.infer<typeof openRouterKeyStatusSchema>;
type KeyAction = "GET" | "PUT" | "POST" | "DELETE";

const endpoint = "/api/settings/openrouter";
const requestFailed = "Could not update your OpenRouter key. Try again.";

async function readStatus(response: Response): Promise<KeyStatus> {
  if (!response.ok) {
    if (response.status === 401) throw new Error("OpenRouter key settings could not be loaded.");
    if (response.status === 422) throw new Error(openRouterKeyErrors[401]);
    if (response.status === 402) throw new Error(openRouterKeyErrors[402]);
    if (response.status === 429) throw new Error("Too many OpenRouter key checks. Try again later.");
    throw new Error(requestFailed);
  }
  const parsed = openRouterKeyStatusSchema.safeParse(await response.json());
  if (!parsed.success) throw new Error(requestFailed);
  return parsed.data;
}

export default function OpenRouterKeySection() {
  const { t } = useI18n();
  const inputRef = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<KeyStatus | null>(null);
  const [pending, setPending] = useState<KeyAction | null>("GET");
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void fetch(endpoint, { signal: controller.signal })
      .then(readStatus)
      .then(setStatus)
      .catch(() => {
        if (!controller.signal.aborted) setError("OpenRouter key settings could not be loaded.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setPending(null);
      });
    return () => controller.abort();
  }, []);

  async function act(method: KeyAction, key?: string) {
    setPending(method);
    setError("");
    const run = async () => {
      const response = await fetch(endpoint, {
        method,
        ...(key !== undefined && {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ key }),
        }),
      });
      setStatus(await readStatus(response));
      if ((method === "PUT" || method === "DELETE") && inputRef.current) {
        inputRef.current.value = "";
      }
    };
    await run()
      .catch((error: unknown) => {
        // display fixed messages from readStatus, even if a transport error includes extra data
        const message = error instanceof Error ? error.message : "";
        setError(
          isOpenRouterKeyErrorMessage(message) ||
          message === "Too many OpenRouter key checks. Try again later."
            ? message
            : requestFailed,
        );
      })
      .finally(() => setPending(null));
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const key = inputRef.current?.value.trim();
    if (key) void act("PUT", key);
  }

  const invalid = status?.status === "invalid" || status?.status === "insufficient-credits";
  const statusText = status?.status === "invalid" ? openRouterKeyErrors[401]
    : status?.status === "insufficient-credits" ? openRouterKeyErrors[402]
      : status?.configured ? "Your OpenRouter key is verified."
        : status ? "No personal key configured." : "";

  return (
    <div {...settingRow("openrouter-key")} className="space-y-3 border-t border-border-subtle pt-5">
      <div>
        <h3 className="text-sm/6 font-medium text-text">{t("OpenRouter API key")}</h3>
        <p className="text-xs text-text-tertiary">
          {t("Use your OpenRouter credits for AI generation. The model stays server-managed. Remove your key to use OghmaNotes AI again.")}
        </p>
      </div>
      {status ? (
        <form className="space-y-3" onSubmit={save}>
          <div>
            <label htmlFor="openrouter-key" className="block text-sm/6 font-medium text-text">
              {t(status.configured ? "New OpenRouter API key" : "Personal OpenRouter API key")}
            </label>
            <input
              ref={inputRef}
              id="openrouter-key"
              type="password"
              autoComplete="new-password"
              spellCheck={false}
              maxLength={256}
              required
              disabled={pending !== null}
              className={inputClass}
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={saveBtnClass} disabled={pending !== null}>
              {t(status.configured ? "Replace key" : "Save key")}
            </button>
            {status.configured && (
              <>
                <button type="button" className={secondaryBtnClass} disabled={pending !== null} onClick={() => void act("POST")}>
                  {t("Test key")}
                </button>
                <button type="button" className={dangerOutlineBtnClass} disabled={pending !== null} onClick={() => void act("DELETE")}>
                  {t("Remove key")}
                </button>
              </>
            )}
          </div>
        </form>
      ) : !pending && (
        <button type="button" className={secondaryBtnClass} onClick={() => void act("GET")}>
          {t("Retry")}
        </button>
      )}
      <p className={invalid && !pending ? "text-xs text-error-700 dark:text-error-400" : "text-xs text-text-secondary"} aria-live="polite">
        {pending ? t("Working...") : !error && statusText ? t(statusText) : ""}
      </p>
      {error && <p className="text-xs text-error-700 dark:text-error-400" role="alert">{t(error)}</p>}
    </div>
  );
}
