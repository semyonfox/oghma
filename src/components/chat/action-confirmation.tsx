"use client";

import { userMessage } from "@/lib/user-message";
import { useEffect, useState } from "react";
import { z } from "zod";
import useNoteTreeStore from "@/lib/notes/state/tree";
import { publishWorkspaceInvalidation } from "@/lib/notes/workspace-invalidation";

const CALENDAR_TOOLS = new Set(["addTimeBlock", "completeTimeBlock"]);
const NOTE_TOOLS = new Set(["makeMDNote", "renameNote", "moveNote"]);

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
});

export default function ActionConfirmation({ actionId }: { actionId: string }) {
  const [action, setAction] = useState<z.infer<typeof actionSchema> | null>(
    null,
  );
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    fetch(`/api/chat/actions/${actionId}`, { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok)
          throw new Error("This action is unavailable or expired.");
        const value = actionSchema.parse(await response.json());
        if (active) setAction(value);
      })
      .catch((error: unknown) => {
        if (active)
          setError(
            userMessage(error, "Could not load action."),
          );
      });
    return () => {
      active = false;
    };
  }, [actionId]);
  const currentAction = action?.id === actionId ? action : null;
  async function decide(decision: "approve" | "reject") {
    if (!currentAction || currentAction.status !== "pending") return;
    setBusy(true);
    setError("");
    const run = async () => {
      const response = await fetch(`/api/chat/actions/${actionId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision }),
      });
      if (!response.ok)
        throw new Error(
          "Action could not finish. Check the destination before requesting it again.",
        );
      const value = z
        .object({ status: z.string() })
        .parse(await response.json());
      // an open calendar view only learns about chat-made blocks from this event
      if (
        value.status === "completed" &&
        CALENDAR_TOOLS.has(currentAction.tool_name)
      ) {
        window.dispatchEvent(new CustomEvent("oghma:time-block-changed"));
      }
      if (value.status === "completed" && NOTE_TOOLS.has(currentAction.tool_name)) {
        announceTreeChange();
      }
      setAction((current) =>
        current?.id === actionId
          ? { ...current, status: value.status }
          : current,
      );
    };
    await run()
      .catch((error: unknown) => {
        setError(
          userMessage(error, "Could not finish action."),
        );
      })
      .finally(() => {
        setBusy(false);
      });
  }
  return (
    <section className="my-3 space-y-3 rounded-radius-lg border border-border-subtle bg-surface p-4">
      <p className="font-semibold">Review proposed action</p>
      {currentAction && (
        <>
          <p>{currentAction.tool_name}</p>
          {currentAction.target_origin && (
            <p>Canvas destination: {currentAction.target_origin}</p>
          )}
          <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words text-sm">
            {JSON.stringify(currentAction.input, null, 2)}
          </pre>
          {currentAction.status === "pending" ? (
            <>
              <p>
                This action has not run. Check the destination and every value
                before approving.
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
            <p role="status">Action {currentAction.status}</p>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
