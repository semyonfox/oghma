import { z } from "zod";
import { boardSchema, type StudyBoard } from "./types";

// a board the page could not confirm saved before it went away. the exit PUT is
// fire-and-forget, so the page keeps this copy and settles it on the next load
const draftSchema = z.object({
  board: boardSchema,
  // the server version the board was edited on top of
  version: z.number().int().nonnegative(),
  // the board a save was carrying when the page went away, if one was
  submitted: boardSchema.nullable(),
});
export type BoardDraft = z.infer<typeof draftSchema>;

const key = (mapId: string) => `oghma:study-map-draft:${mapId}`;

// storage can be missing or blocked (private mode, quota), and a lost draft is
// no worse than the old behaviour, so every access fails quietly
export function readBoardDraft(mapId: string): BoardDraft | null {
  try {
    const raw = window.localStorage.getItem(key(mapId));
    if (!raw) return null;
    const parsed = draftSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function writeBoardDraft(mapId: string, draft: BoardDraft) {
  try {
    window.localStorage.setItem(key(mapId), JSON.stringify(draft));
  } catch {
    // see readBoardDraft
  }
}

export function clearBoardDraft(mapId: string) {
  try {
    window.localStorage.removeItem(key(mapId));
  } catch {
    // see readBoardDraft
  }
}

// postgres jsonb reorders object keys, so boards compare by value
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, entry]) => entry !== undefined)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([name, entry]) => [name, canonical(entry)]),
    );
  return value;
}
const sameBoard = (a: StudyBoard, b: StudyBoard) =>
  JSON.stringify(canonical({ ...a, layout: 3 })) ===
  JSON.stringify(canonical({ ...b, layout: 3 }));

export type DraftOutcome =
  // the server already has the draft
  | { kind: "saved" }
  // nothing else touched the map, so the draft saves on top of this version
  | { kind: "resume"; board: StudyBoard; version: number }
  // someone else saved in between, so the user picks
  | { kind: "conflict"; board: StudyBoard; version: number };

/**
 * settles a draft against the board the server has now. every save adds one
 * to the version, so one step past the draft is either the exit save, the save
 * that was in flight, or another tab, and only the board tells them apart
 */
export function settleBoardDraft(
  draft: BoardDraft,
  server: { board: StudyBoard; version: number },
): DraftOutcome {
  if (sameBoard(server.board, draft.board)) return { kind: "saved" };
  if (server.version === draft.version)
    return { kind: "resume", board: draft.board, version: server.version };
  if (
    server.version === draft.version + 1 &&
    draft.submitted &&
    sameBoard(server.board, draft.submitted)
  )
    return { kind: "resume", board: draft.board, version: server.version };
  return { kind: "conflict", board: draft.board, version: draft.version };
}
