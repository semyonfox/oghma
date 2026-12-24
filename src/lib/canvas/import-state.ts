// the per-file Canvas import lifecycle (app.canvas_imports.status)
// migration 098 enforces the same table in Postgres, so keep the two in step

export const CANVAS_IMPORT_STATUSES = [
  "pending",
  "downloading",
  "processing",
  "indexing",
  "pending_extract",
  "pending_retry",
  "pending_marker",
  "pending_cache",
  "complete",
  "error",
  "forbidden",
  "cancelled",
] as const;

export type CanvasImportStatus = (typeof CANVAS_IMPORT_STATUSES)[number];

export const TERMINAL_CANVAS_IMPORT_STATUSES = [
  "complete",
  "error",
  "forbidden",
  "cancelled",
] as const satisfies readonly CanvasImportStatus[];

// ended without a usable file, so it can be imported again
const FAILED_CANVAS_IMPORT_STATUSES: ReadonlySet<string> = new Set<CanvasImportStatus>([
  "error",
  "forbidden",
  "cancelled",
]);

export function isFailedCanvasImport(status: string) {
  return FAILED_CANVAS_IMPORT_STATUSES.has(status);
}

// in-flight rows move freely between stages because recovery, retries and the
// marker handoff all rewind, so only the exits from a terminal state are fenced.
// error, forbidden and cancelled may only start a new generation or a retry,
// and complete never changes (a reimport skips a finished row)
export const CANVAS_IMPORT_TRANSITIONS: Readonly<Record<CanvasImportStatus, readonly CanvasImportStatus[]>> = {
  pending: CANVAS_IMPORT_STATUSES,
  downloading: CANVAS_IMPORT_STATUSES,
  processing: CANVAS_IMPORT_STATUSES,
  indexing: CANVAS_IMPORT_STATUSES,
  pending_extract: CANVAS_IMPORT_STATUSES,
  pending_retry: CANVAS_IMPORT_STATUSES,
  pending_marker: CANVAS_IMPORT_STATUSES,
  pending_cache: CANVAS_IMPORT_STATUSES,
  complete: ["complete"],
  error: ["error", "pending", "downloading", "forbidden"],
  forbidden: ["forbidden", "pending", "downloading", "error"],
  cancelled: ["cancelled", "pending", "downloading", "forbidden", "error"],
};

export function canTransitionCanvasImport(from: CanvasImportStatus, to: CanvasImportStatus) {
  return CANVAS_IMPORT_TRANSITIONS[from].includes(to);
}
