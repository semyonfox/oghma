"use client";

import { LS_ACTIVE_JOB } from "@/lib/canvas/active-job";
import { clearDeduplicationCache } from "@/lib/notes/api/request-deduplicator";
import { noteCacheInstance, uiCache } from "@/lib/notes/cache";
import useLayoutStore from "@/lib/notes/state/layout";
import useNoteStore from "@/lib/notes/state/note";
import useNoteTreeStore from "@/lib/notes/state/tree";
import useSaveIndicatorStore from "@/lib/notes/state/save-indicator";
import useSyncStatusStore from "@/lib/notes/state/sync-status";
import {
  beginDraftCacheReset,
  clearAllDrafts,
  finishDraftCacheReset,
  quarantineUnownedDrafts,
  waitForDraftWrites,
} from "@/lib/notes/draft-cache";
import { clearPdfCache } from "@/lib/notes/pdf-cache/store";
import { clearPdfPageImages } from "@/lib/notes/pdf-cache/page-store";

let resetInFlight: Promise<void> | null = null;
let cacheClearQueue = Promise.resolve();
let unownedQuarantinePending = false;
// a clear that failed part way still has to happen before any draft is kept
let draftClearPending = false;
const OWNER_STORAGE_KEY = "oghmaNotes-workspace-owner";
const LEGACY_NOTE_PREFIX = "legacy-unowned-note:";

interface PersistedOwner {
  known: boolean;
  userId: string | null;
}

function readPersistedOwner(): PersistedOwner {
  if (typeof window === "undefined") return { known: false, userId: null };
  try {
    const value = window.localStorage.getItem(OWNER_STORAGE_KEY);
    if (value === null) return { known: false, userId: null };
    const parsed: unknown = JSON.parse(value);
    if (parsed === null) return { known: true, userId: null };
    if (typeof parsed === "string" && parsed.length > 0) {
      return { known: true, userId: parsed };
    }
    return { known: false, userId: null };
  } catch {
    return { known: false, userId: null };
  }
}

async function quarantineUnownedNotes(): Promise<void> {
  const noteIds = await noteCacheInstance.keys();
  for (const noteId of noteIds) {
    const backupKey = `${LEGACY_NOTE_PREFIX}${noteId}`;
    const existingBackup = await uiCache.getItem<unknown>(backupKey);
    if (existingBackup !== undefined) continue;

    const note = await noteCacheInstance.getItem<unknown>(noteId);
    if (note !== undefined) await uiCache.setItem(backupKey, note);
  }
}

function persistOwner(userId: string | null): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(OWNER_STORAGE_KEY, JSON.stringify(userId));
  } catch {
    // The in-memory generation guard still protects the active page.
  }
}

function adoptWorkspaceSession(userId: string | null): void {
  const noteGeneration = useNoteStore.getState().resetForSession(userId);
  useNoteTreeStore.getState().resetForSession(userId);
  useNoteStore.getState().markSessionReady(noteGeneration);
  persistOwner(userId);
}

export async function resetWorkspaceClientState(
  userId: string | null,
  options: { quarantineUnowned?: boolean; keepDrafts?: boolean } = {},
): Promise<void> {
  const keepDrafts = options.keepDrafts === true && !draftClearPending;
  // kept drafts still belong to the persisted owner, so nobody can read or
  // write them until that account is back
  const draftsLocked = keepDrafts && userId === null;
  if (!keepDrafts) draftClearPending = true;
  if (options.quarantineUnowned) unownedQuarantinePending = true;
  const shouldQuarantine = unownedQuarantinePending;
  const draftGeneration = beginDraftCacheReset();
  try {
    window.localStorage.removeItem(LS_ACTIVE_JOB);
  } catch {
    // Canvas also fences its in-memory owner with the workspace generation.
  }
  const noteGeneration = useNoteStore.getState().resetForSession(userId);
  useNoteTreeStore.getState().resetForSession(userId);
  useLayoutStore.getState().resetWorkspace();
  useSyncStatusStore.setState({ status: {} });
  useSaveIndicatorStore.setState({ files: {} });
  clearDeduplicationCache();

  const clearing = cacheClearQueue
    .catch(() => {})
    .then(async () => {
      await waitForDraftWrites();
      if (shouldQuarantine) {
        await Promise.all([
          quarantineUnownedNotes(),
          quarantineUnownedDrafts(),
        ]);
      }
      await Promise.all([
        noteCacheInstance.clear(),
        keepDrafts ? undefined : clearAllDrafts(),
        uiCache.removeItem("tree"),
        // cached PDF bytes belong to the previous account too. best effort:
        // IndexedDB can be unavailable (private mode) and that must not block sign-in
        clearPdfCache().catch(() => {}),
        clearPdfPageImages().catch(() => {}),
      ]);
    })
    .then(() => {
      if (!draftsLocked) finishDraftCacheReset(draftGeneration);
      useNoteStore.getState().markSessionReady(noteGeneration);
      const state = useNoteStore.getState();
      if (shouldQuarantine) unownedQuarantinePending = false;
      if (state.generation === noteGeneration && state.ownerUserId === userId) {
        if (!keepDrafts) draftClearPending = false;
        if (!draftsLocked) persistOwner(userId);
      }
    });
  cacheClearQueue = clearing.then(() => undefined, () => undefined);
  resetInFlight = clearing;
  try {
    await clearing;
  } finally {
    if (resetInFlight === clearing) resetInFlight = null;
  }
}

export async function reconcileWorkspaceSession(
  userId: string | null,
  options: { dropDrafts?: boolean } = {},
): Promise<boolean> {
  const treeState = useNoteTreeStore.getState();
  const noteState = useNoteStore.getState();
  const freshClientState =
    treeState.generation === 0 && noteState.generation === 0;
  const persistedOwner = readPersistedOwner();
  // the drafts of a session that first looked expired are still on disk
  const draftsToDrop = options.dropDrafts === true && persistedOwner.userId !== null;
  if (
    !freshClientState &&
    !draftsToDrop &&
    treeState.ownerUserId === userId &&
    noteState.ownerUserId === userId
  ) {
    if (resetInFlight) await resetInFlight;
    if (useNoteStore.getState().sessionReady) return false;
  }

  if (
    freshClientState &&
    persistedOwner.known &&
    persistedOwner.userId === userId
  ) {
    adoptWorkspaceSession(userId);
    return false;
  }

  // an expired session is not a sign-out: the owner's drafts wait for them.
  // any other account still clears them
  const draftOwner = persistedOwner.userId;
  const keepDrafts =
    !options.dropDrafts &&
    draftOwner !== null &&
    (userId === null
      ? noteState.ownerUserId === null || noteState.ownerUserId === draftOwner
      : userId === draftOwner && noteState.ownerUserId === null);

  await resetWorkspaceClientState(userId, {
    quarantineUnowned: freshClientState && !persistedOwner.known,
    keepDrafts,
  });
  return true;
}
