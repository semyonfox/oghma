import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  CANVAS_IMPORT_STATUSES,
  CANVAS_IMPORT_TRANSITIONS,
  TERMINAL_CANVAS_IMPORT_STATUSES,
  canTransitionCanvasImport,
} from "@/lib/canvas/import-state";

const migrationSql = readFileSync(
  join(
    dirname(fileURLToPath(import.meta.url)),
    "../../../database/migrations/098_canvas_import_status_guard.sql",
  ),
  "utf8",
);

function quotedStatuses(list: string): string[] {
  return [...list.matchAll(/'([a-z_]+)'/g)].map((match) => match[1]);
}

// The trigger only runs when the status changes, so a row may keep its status.
function distinctTargets(sql: string): Map<string, string[]> {
  const edges = new Map<string, Set<string>>();
  for (const match of sql.matchAll(
    /OLD\.status = '([a-z_]+)' AND NEW\.status = '([a-z_]+)'/g,
  )) {
    const targets = edges.get(match[1]) ?? new Set<string>();
    targets.add(match[2]);
    edges.set(match[1], targets);
  }
  for (const match of sql.matchAll(
    /OLD\.status = '([a-z_]+)' AND NEW\.status IN \(([^)]+)\)/g,
  )) {
    const targets = edges.get(match[1]) ?? new Set<string>();
    for (const status of quotedStatuses(match[2])) targets.add(status);
    edges.set(match[1], targets);
  }
  return new Map(
    [...edges].map(([status, targets]) => [status, [...targets].sort()]),
  );
}

describe("canvas import status transitions", () => {
  it("rejects reviving a finished file", () => {
    expect(canTransitionCanvasImport("complete", "pending")).toBe(false);
    expect(canTransitionCanvasImport("complete", "downloading")).toBe(false);
    expect(canTransitionCanvasImport("complete", "error")).toBe(false);
    expect(canTransitionCanvasImport("error", "complete")).toBe(false);
    expect(canTransitionCanvasImport("error", "cancelled")).toBe(false);
    expect(canTransitionCanvasImport("forbidden", "indexing")).toBe(false);
    expect(canTransitionCanvasImport("cancelled", "complete")).toBe(false);
  });

  it("still allows a failed or stopped file to be imported again", () => {
    expect(canTransitionCanvasImport("error", "pending")).toBe(true);
    expect(canTransitionCanvasImport("error", "downloading")).toBe(true);
    expect(canTransitionCanvasImport("error", "forbidden")).toBe(true);
    expect(canTransitionCanvasImport("forbidden", "pending")).toBe(true);
    expect(canTransitionCanvasImport("forbidden", "error")).toBe(true);
    expect(canTransitionCanvasImport("cancelled", "pending")).toBe(true);
    expect(canTransitionCanvasImport("cancelled", "downloading")).toBe(true);
    expect(canTransitionCanvasImport("cancelled", "error")).toBe(true);
    expect(canTransitionCanvasImport("pending", "downloading")).toBe(true);
    expect(canTransitionCanvasImport("indexing", "complete")).toBe(true);
    expect(canTransitionCanvasImport("pending_extract", "indexing")).toBe(true);
  });

  it("keeps the database guard on the same terminal edges", () => {
    const edges = distinctTargets(migrationSql);
    for (const status of TERMINAL_CANVAS_IMPORT_STATUSES) {
      const allowed = CANVAS_IMPORT_TRANSITIONS[status]
        .filter((next) => next !== status)
        .slice()
        .sort();
      const guarded = (edges.get(status) ?? [])
        .filter((next) => next !== status)
        .sort();
      expect(guarded).toEqual(allowed);
    }
    expect([...edges.keys()].sort()).toEqual(
      [...TERMINAL_CANVAS_IMPORT_STATUSES].sort(),
    );

    const check = migrationSql.match(
      /canvas_imports_status_check CHECK \(status IN \(([\s\S]*?)\)\)/,
    );
    expect(check).not.toBeNull();
    expect(quotedStatuses(check?.[1] ?? "").sort()).toEqual(
      [...CANVAS_IMPORT_STATUSES].sort(),
    );
  });
});
