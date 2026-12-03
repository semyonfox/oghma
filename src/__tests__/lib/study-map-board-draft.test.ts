import { describe, expect, it } from "vitest";
import { settleBoardDraft } from "@/lib/study-map/board-draft";
import type { StudyBoard } from "@/lib/study-map/types";

const NOTE = "note:11111111-1111-4111-8111-111111111111";
const board = (x: number): StudyBoard => ({
  layout: 3,
  placements: [{ id: NOTE, x, y: 0, pinned: false, topicId: null }],
  weeks: {},
  links: [],
  viewport: null,
});

describe("settleBoardDraft", () => {
  it("resumes the latest move when the save in flight landed and the exit save was refused", () => {
    // move to 1 starts a PUT on version 4, move to 2 happens, the tab closes
    const outcome = settleBoardDraft(
      { board: board(2), version: 4, submitted: board(1) },
      { board: board(1), version: 5 },
    );
    expect(outcome).toEqual({ kind: "resume", board: board(2), version: 5 });
  });

  it("resumes on the same version when nothing reached the server", () => {
    expect(
      settleBoardDraft(
        { board: board(2), version: 4, submitted: null },
        { board: board(0), version: 4 },
      ),
    ).toEqual({ kind: "resume", board: board(2), version: 4 });
  });

  it("drops the draft when the exit save landed, whatever order jsonb kept the keys in", () => {
    const stored = JSON.parse(
      '{"weeks":{},"viewport":null,"links":[],"placements":[{"y":0,"pinned":false,"x":2,"topicId":null,"id":"' +
        NOTE +
        '"}],"layout":3}',
    ) as StudyBoard;
    expect(
      settleBoardDraft(
        { board: board(2), version: 4, submitted: board(1) },
        { board: stored, version: 5 },
      ),
    ).toEqual({ kind: "saved" });
  });

  it("asks the user when another tab saved in between", () => {
    expect(
      settleBoardDraft(
        { board: board(2), version: 4, submitted: null },
        { board: board(9), version: 5 },
      ),
    ).toEqual({ kind: "conflict", board: board(2), version: 4 });
    expect(
      settleBoardDraft(
        { board: board(2), version: 4, submitted: board(1) },
        { board: board(9), version: 6 },
      ),
    ).toEqual({ kind: "conflict", board: board(2), version: 4 });
  });
});
