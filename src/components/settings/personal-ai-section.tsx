"use client";

import { type FormEvent, useEffect, useState } from "react";
import { translateAiError } from "@/components/ai/ai-error";
import useI18n from "@/lib/notes/hooks/use-i18n";
import {
  parsePersonalAiMessage,
  personalAiMessage,
  personalAiServiceIds,
  personalAiServices,
  personalAiStateSchema,
  PLATFORM_AI,
  type ActiveAi,
  type PersonalAiServiceId,
  type PersonalAiState,
} from "@/lib/personal-ai";
import { settingRow } from "@/lib/settings/sections";
import { cn, dangerOutlineBtnClass, errorTextClass, inputClass, neutralChipClass, saveBtnClass, secondaryBtnClass } from "./settings-utils";

type Method = "GET" | "PUT" | "POST" | "PATCH" | "DELETE";

const endpoint = "/api/settings/ai-keys";
const loadFailed = "AI key settings could not be loaded.";
const requestFailed = "Could not update your AI keys. Try again.";
const tooMany = "Too many key checks. Try again later.";
const linkClass = "text-accent underline hover:text-accent-hover";

/** either the new state or an error that is safe to show. nothing else from the response is */
async function send(method: Method, body?: object, signal?: AbortSignal): Promise<PersonalAiState | string> {
  const response = await fetch(endpoint, {
    method,
    signal,
    ...(body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  const data: unknown = await response.json();
  if (response.ok) return personalAiStateSchema.parse(data);
  if (response.status === 429) return tooMany;
  const message = data && typeof data === "object" && "error" in data ? data.error : null;
  return typeof message === "string" && parsePersonalAiMessage(message) ? message : requestFailed;
}

export default function PersonalAiSection({ platformModel }: { platformModel: string }) {
  const { t, activeLocale } = useI18n();
  const [state, setState] = useState<PersonalAiState | null>(null);
  const [pending, setPending] = useState(true);
  const [open, setOpen] = useState<PersonalAiServiceId | null>(null);
  const [notice, setNotice] = useState<{ about: PersonalAiServiceId | null; text: string; error: boolean } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void send("GET", undefined, controller.signal)
      .then((result) => {
        if (typeof result === "string") throw new Error(result);
        setState(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) setNotice({ about: null, text: loadFailed, error: true });
      })
      .finally(() => {
        if (!controller.signal.aborted) setPending(false);
      });
    return () => controller.abort();
  }, []);

  async function act(method: Method, body?: object, about: PersonalAiServiceId | null = null): Promise<boolean> {
    setPending(true);
    setNotice(null);
    const result = await send(method, body).catch(() => requestFailed);
    setPending(false);
    if (typeof result === "string") {
      setNotice({ about, text: result, error: true });
      return false;
    }
    setState(result);
    if (method === "POST" && about && !result.keys[about]?.failure) {
      setNotice({ about, text: "The key works.", error: false });
    }
    return true;
  }

  async function save(event: FormEvent<HTMLFormElement>, service: PersonalAiServiceId) {
    event.preventDefault();
    const form = event.currentTarget;
    const key = new FormData(form).get("key");
    if (typeof key !== "string" || !key.trim()) return;
    if (await act("PUT", { service, key: key.trim() }, service)) {
      form.reset();
      setOpen(null);
    }
  }

  function choice(id: ActiveAi, name: string, model: string, usable: boolean) {
    return (
      <label className={cn("flex min-h-11 min-w-0 flex-1 items-center gap-3 py-2", usable && "cursor-pointer")}>
        <input
          type="radio"
          name="ai-service"
          className="size-4 shrink-0 accent-accent"
          checked={state?.active === id}
          disabled={!usable || pending}
          onChange={() => void act("PATCH", { active: id }, id === PLATFORM_AI ? null : id)}
        />
        <span className="min-w-0">
          <span className="flex flex-wrap items-center gap-x-2 text-sm font-medium text-text">
            {name}
            {state?.active === id && <span className={neutralChipClass}>{t("In use")}</span>}
          </span>
          <span className="block break-words text-xs text-text-tertiary">{model}</span>
        </span>
      </label>
    );
  }

  function serviceRow(id: PersonalAiServiceId, current: PersonalAiState) {
    const service = personalAiServices[id];
    const saved = current.keys[id];
    const expanded = open === id;
    const panelId = `ai-key-${id}`;
    const failure = saved?.failure ? personalAiMessage(id, saved.failure) : null;
    const message = notice?.about === id ? notice : null;
    return (
      <li key={id} className="px-3">
        <div className="flex items-center gap-3">
          {choice(id, service.name, service.model?.name ?? t("The same model as OghmaNotes AI"), saved !== null)}
          <button
            type="button"
            className={cn(secondaryBtnClass, "shrink-0")}
            aria-expanded={expanded}
            aria-label={`${service.name}: ${t(saved ? "Manage" : "Add key")}`}
            aria-controls={panelId}
            onClick={() => {
              setNotice(null);
              setOpen(expanded ? null : id);
            }}
          >
            {t(saved ? "Manage" : "Add key")}
          </button>
        </div>
        {failure && message?.text !== failure && (
          <p className={cn("pb-3 text-xs", errorTextClass)}>
            {translateAiError(t, failure)}{" "}
            {current.active === id && (
              <button type="button" disabled={pending} className={cn("font-medium", linkClass)} onClick={() => void act("PATCH", { active: PLATFORM_AI })}>
                {t("Use OghmaNotes AI")}
              </button>
            )}
          </p>
        )}
        <div id={panelId} hidden={!expanded} className="space-y-3 border-t border-border-subtle py-3">
          <p className="text-xs text-text-secondary">
            {t(service.retention)}{" "}
            <a href={service.retentionUrl} target="_blank" rel="noreferrer" className={linkClass}>
              {t("How {service} keeps your data", { service: service.name })}
            </a>
          </p>
          {service.note && <p className="text-xs text-text-secondary">{t(service.note)}</p>}
          <form className="space-y-3" onSubmit={(event) => void save(event, id)}>
            <div>
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <label htmlFor={`${panelId}-input`} className="text-sm/6 font-medium text-text">
                  {t(saved ? "New {service} API key" : "{service} API key", { service: service.name })}
                </label>
                <a href={service.keysUrl} target="_blank" rel="noreferrer" className={cn("text-xs", linkClass)}>
                  {t("Get a key")}
                </a>
              </div>
              <input
                id={`${panelId}-input`}
                name="key"
                type="password"
                autoComplete="new-password"
                spellCheck={false}
                maxLength={256}
                required
                disabled={pending}
                aria-describedby={`${panelId}-cost`}
                className={cn(inputClass, "mt-1")}
              />
              <p id={`${panelId}-cost`} className="mt-1.5 text-xs text-text-tertiary">
                {t("Saving and testing each send one tiny request, billed to your key.")}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="submit" className={saveBtnClass} disabled={pending}>
                {t("Save and use")}
              </button>
              {saved && (
                <>
                  <button type="button" className={secondaryBtnClass} disabled={pending} onClick={() => void act("POST", { service: id }, id)}>
                    {t("Test key")}
                  </button>
                  <button type="button" className={dangerOutlineBtnClass} disabled={pending} onClick={() => void act("DELETE", { service: id }, id)}>
                    {t("Remove key")}
                  </button>
                </>
              )}
            </div>
          </form>
          {saved?.lastVerifiedAt && !saved.failure && (
            <p className="text-xs text-text-tertiary">
              {t("Last worked {date}.", {
                date: new Intl.DateTimeFormat(activeLocale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(saved.lastVerifiedAt)),
              })}
            </p>
          )}
        </div>
        {message && (
          <p role={message.error ? "alert" : "status"} className={cn("pb-3 text-xs", message.error ? errorTextClass : "text-text-secondary")}>
            {translateAiError(t, message.text)}
          </p>
        )}
      </li>
    );
  }

  return (
    <fieldset {...settingRow("ai-model")} className="min-w-0">
      <legend className="text-sm/6 font-medium text-text">{t("AI service")}</legend>
      <p className="text-xs text-text-tertiary">
        {t("Used for chat, quizzes, summaries and study maps. With your own key, that service bills you directly.")}
      </p>
      <p className="mt-1 text-xs text-text-tertiary">
        {t("Searching your notes, reading imported PDFs and sorting files into study map topics always run on OghmaNotes AI, even with your own key. Anthropic has nothing that can do the search part, and changing it would mean indexing all your notes again.")}
      </p>
      {state && (
        <ul {...settingRow("ai-keys")} className="mt-3 divide-y divide-border-subtle rounded-radius-md border border-border">
          <li className="px-3">{choice(PLATFORM_AI, "OghmaNotes AI", platformModel, true)}</li>
          {personalAiServiceIds.map((id) => serviceRow(id, state))}
        </ul>
      )}
      {!state && !pending && (
        <button type="button" className={cn(secondaryBtnClass, "mt-3")} onClick={() => void act("GET")}>
          {t("Retry")}
        </button>
      )}
      <p className="mt-2 text-xs text-text-secondary" aria-live="polite">{pending ? t("Working...") : ""}</p>
      {notice && !notice.about && <p role="alert" className={cn("text-xs", errorTextClass)}>{t(notice.text)}</p>}
    </fieldset>
  );
}
