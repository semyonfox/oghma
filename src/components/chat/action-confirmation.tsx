"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ChevronDownIcon } from "@heroicons/react/24/outline";
import { z } from "zod";
import { actionPreviewSchema, type ActionPreview } from "@/lib/chat/action-preview";
import useI18n from "@/lib/notes/hooks/use-i18n";
import { userMessage } from "@/lib/user-message";
import useNoteTreeStore from "@/lib/notes/state/tree";
import { publishWorkspaceInvalidation } from "@/lib/notes/workspace-invalidation";

const CALENDAR_TOOLS = new Set(["changeTimetable", "addDeadlines"]);
const NOTE_TOOLS = new Set(["makeMDNote", "organiseFiles", "trashFiles"]);

// the server runs approved note actions, so no tab has seen the change yet.
// other tabs reload from the broadcast, and this one reloads its own tree
function announceTreeChange(): void {
  const tree = useNoteTreeStore.getState();
  if (tree.ownerUserId) publishWorkspaceInvalidation(tree.ownerUserId, "tree");
  if (tree.initLoaded) void tree.refreshTree();
}

const actionSchema = z.object({
  id: z.string().uuid(),
  tool_name: z.string(),
  input: z.unknown(),
  status: z.string(),
  target_origin: z.string().nullable().optional(),
  preview: actionPreviewSchema.nullish(),
  can_undo: z.boolean().default(false),
  undone: z.boolean().default(false),
});
type Action = z.infer<typeof actionSchema>;
type Decision = "approve" | "reject" | "undo";

const resultSchema = z.object({
  status: z.string(),
  href: z.string().optional(),
  undone: z.boolean().optional(),
  left: z.number().optional(),
});
const errorSchema = z.object({ error: z.string() });

export default function ActionConfirmation({ actionId }: { actionId: string }) {
  const [action, setAction] = useState<Action | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    fetch(`/api/chat/actions/${actionId}`, { cache: "no-store" })
      .then(async (response) => {
        if (response.status === 404) {
          if (active) setNote("This suggestion has expired. Ask again if you still want it.");
          return;
        }
        if (!response.ok) throw new Error("Could not load this suggestion.");
        const value = actionSchema.parse(await response.json());
        if (active) setAction(value);
      })
      .catch((error: unknown) => {
        if (active) setError(userMessage(error, "Could not load this suggestion."));
      });
    return () => {
      active = false;
    };
  }, [actionId]);
  const currentAction = action?.id === actionId ? action : null;
  async function decide(decision: Decision) {
    if (!currentAction) return;
    setBusy(true);
    setError("");
    let refused = false;
    const run = async () => {
      const response = await fetch(`/api/chat/actions/${actionId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision }),
      });
      if (!response.ok) {
        refused = response.status === 429;
        const problem = errorSchema.safeParse(await response.json().catch(() => null));
        throw new Error(problem.success ? problem.data.error : "That did not work. Check before you ask again.");
      }
      const result = resultSchema.parse(await response.json());
      if (result.status === "completed") {
        // an open calendar view only learns about chat-made changes from this event
        if (CALENDAR_TOOLS.has(currentAction.tool_name))
          window.dispatchEvent(new CustomEvent("oghma:time-block-changed"));
        if (NOTE_TOOLS.has(currentAction.tool_name)) announceTreeChange();
      }
      if (result.left)
        setNote(`${result.left} ${result.left === 1 ? "was" : "were"} changed since, so ${result.left === 1 ? "it" : "they"} stayed as ${result.left === 1 ? "it is" : "they are"}.`);
      setAction((current) =>
        current?.id === actionId
          ? {
              ...current,
              status: result.status,
              undone: result.undone ?? false,
              can_undo: decision === "approve" && !!current.preview,
              preview: current.preview && result.href ? { ...current.preview, href: result.href } : current.preview,
            }
          : current,
      );
    };
    await run()
      .catch((error: unknown) => {
        setError(userMessage(error, "That did not work. Check before you ask again."));
        if (decision === "approve" && !refused)
          setAction((current) => (current?.id === actionId ? { ...current, status: "failed" } : current));
      })
      .finally(() => {
        setBusy(false);
      });
  }
  return (
    <>
      {currentAction &&
        (currentAction.preview ? (
          <ChangeCard action={currentAction} preview={currentAction.preview} busy={busy} decide={decide} />
        ) : (
          <CanvasCard action={currentAction} busy={busy} decide={decide} />
        ))}
      {note && <p className="my-2 text-sm text-text-secondary">{note}</p>}
      {error && <p role="alert" className="my-2 text-sm text-error-700 dark:text-error-300">{error}</p>}
    </>
  );
}

interface CardProps {
  action: Action;
  busy: boolean;
  decide: (decision: Decision) => Promise<void>;
}

const showWhole = (card: HTMLElement | null) => card?.scrollIntoView({ block: "nearest" });

const quietButton =
  "min-h-11 rounded-radius-md px-3 text-sm font-medium text-text-secondary hover:bg-subtle hover:text-text disabled:opacity-50 lg:min-h-9";

function ChangeCard({ action, preview, busy, decide }: CardProps & { preview: ActionPreview }) {
  const { t } = useI18n();
  if (action.status !== "pending") {
    const done = action.status === "completed";
    const canUndo = action.can_undo && !action.undone;
    const href = done && !action.undone ? preview.href : undefined;
    const room = href && canUndo ? "pr-32" : href || canUndo ? "pr-16" : "";
    return (
      <div className="relative my-3 rounded-radius-lg border border-border-subtle bg-surface px-4 py-1 text-sm">
        {done ? (
          <details className="group">
            <summary className={`flex min-h-11 cursor-pointer list-none items-center gap-1.5 text-text lg:min-h-9 [&::-webkit-details-marker]:hidden ${room}`}>
              <span role="status">{action.undone ? `Undone: ${preview.done}` : preview.done}</span>
              <ChevronDownIcon aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-text-secondary transition-transform group-open:rotate-180" />
            </summary>
            <div className="max-h-96 space-y-4 overflow-y-auto pb-3 pt-1"><ChangeList preview={preview} /></div>
          </details>
        ) : (
          <p role="status" className="py-2 text-text">{action.status === "rejected" ? "Nothing changed" : "Not done"}</p>
        )}
        <div className="absolute right-2 top-1 flex">
          {href && <Link href={href} className={`${quietButton} inline-flex items-center`}>{t("Open")}</Link>}
          {canUndo && (
            <button type="button" className={quietButton} disabled={busy} onClick={() => void decide("undo")}>{t("Undo")}</button>
          )}
        </div>
      </div>
    );
  }
  return (
    <section ref={showWhole} aria-label={preview.title} className="my-3 scroll-my-4 rounded-radius-lg border border-border-subtle bg-surface">
      <p className="px-4 pt-4 font-semibold text-text">{preview.title}</p>
      <div className="max-h-96 space-y-4 overflow-y-auto px-4 py-3">
        <ChangeList preview={preview} />
      </div>
      <div className="flex gap-2 border-t border-border-subtle p-3">
        <button
          type="button"
          disabled={busy}
          onClick={() => void decide("approve")}
          className={`min-h-11 rounded-radius-md px-4 text-sm font-medium disabled:opacity-50 lg:min-h-9 ${preview.danger ? "bg-error-600 text-white hover:bg-error-700" : "bg-action text-on-action hover:bg-action-hover"}`}
        >
          {preview.confirm}
        </button>
        <button type="button" className={quietButton} disabled={busy} onClick={() => void decide("reject")}>{t("Not now")}</button>
      </div>
    </section>
  );
}

function ChangeList({ preview }: { preview: ActionPreview }) {
  return (
    <>
      {preview.groups.map((group, index) => <ChangeGroup key={index} {...group} />)}
      {preview.body && (
        <pre className="whitespace-pre-wrap break-words border-t border-border-subtle pt-3 font-sans text-sm text-text-secondary">{preview.body}</pre>
      )}
    </>
  );
}

function ChangeGroup({ label, items }: ActionPreview["groups"][number]) {
  const { activeLocale } = useI18n();
  const locale = activeLocale === "en" ? "en-IE" : activeLocale;
  const time = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const day = new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", month: "short" });
  const dayOf = (start?: string) => (start ? day.format(new Date(start)).replace(",", "") : "");
  return (
    <div>
      {label && <p className="mb-1 text-sm font-medium text-text">{label}</p>}
      <ul className="space-y-1 text-sm">
        {items.map((item, index) => {
          const date = dayOf(item.start);
          return (
            <li key={index}>
              {date && date !== dayOf(items[index - 1]?.start) && (
                <p className="pb-0.5 pt-2 text-xs font-medium text-text-secondary">{date}</p>
              )}
              <div className="flex gap-3">
                {item.start && (
                  <span className={`shrink-0 tabular-nums text-text-secondary ${item.end ? "w-24" : "w-11"}`}>
                    {time.format(new Date(item.start))}
                    {item.end && ` – ${time.format(new Date(item.end))}`}
                  </span>
                )}
                <span className="min-w-0 break-words text-text">
                  {item.text}
                  {item.detail && <span className={`text-text-secondary ${item.start ? "block" : ""}`}> {item.detail}</span>}
                </span>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function CanvasCard({ action, busy, decide }: CardProps) {
  return (
    <section className="my-3 space-y-3 rounded-radius-lg border border-border-subtle bg-surface p-4">
      <p className="font-semibold">Review proposed action</p>
      <p>{action.tool_name}</p>
      {action.target_origin && <p>Canvas destination: {action.target_origin}</p>}
      <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words text-sm">
        {JSON.stringify(action.input, null, 2)}
      </pre>
      {action.status === "pending" ? (
        <>
          <p>
            This action has not run. Check the destination and every value
            before approving. It can&apos;t be undone from here.
          </p>
          <div className="flex gap-3">
            <button
              className="min-h-11 rounded-radius-md bg-action px-4 text-on-action hover:bg-action-hover disabled:opacity-50"
              disabled={busy}
              onClick={() => void decide("approve")}
            >
              Approve action
            </button>
            <button
              className="min-h-11 rounded-radius-md border border-border bg-surface px-4 text-text hover:bg-subtle disabled:opacity-50"
              disabled={busy}
              onClick={() => void decide("reject")}
            >
              Reject
            </button>
          </div>
        </>
      ) : (
        <p role="status">Action {action.status}</p>
      )}
    </section>
  );
}
