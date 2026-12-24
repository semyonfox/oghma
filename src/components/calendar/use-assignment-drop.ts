"use client";

import { useState, type DragEvent } from "react";
import { toast } from "sonner";
import useAssignmentStore from "@/lib/notes/state/assignments";
import useCalendarStore from "@/lib/notes/state/calendar";
import useI18n from "@/lib/notes/hooks/use-i18n";

export const ASSIGNMENT_DRAG_TYPE = "application/x-oghma-assignment";
export const STUDY_BLOCK_DRAG_TYPE = "application/x-oghma-study-block";

export default function useAssignmentDrop() {
  const { t } = useI18n();
  const { assignments } = useAssignmentStore();
  const { createTimeBlock, moveTimeBlock, timeBlocks } = useCalendarStore();
  const [dropDate, setDropDate] = useState<string | null>(null);

  const dragOver = (event: DragEvent<HTMLElement>, date: string) => {
    const moving = event.dataTransfer.types.includes(STUDY_BLOCK_DRAG_TYPE);
    if (!moving && !event.dataTransfer.types.includes(ASSIGNMENT_DRAG_TYPE)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = moving ? "move" : "copy";
    setDropDate(date);
  };

  const dragLeave = (event: DragEvent<HTMLElement>) => {
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
    setDropDate(null);
  };

  const drop = async (event: DragEvent<HTMLElement>, start: Date) => {
    setDropDate(null);
    const blockId = event.dataTransfer.getData(STUDY_BLOCK_DRAG_TYPE);
    const moved = timeBlocks.find((block) => block.id === blockId);
    const id = event.dataTransfer.getData(ASSIGNMENT_DRAG_TYPE);
    const assignment = assignments.find((item) => item.id === id);
    if (!moved && !assignment) return;
    event.preventDefault();
    if (moved && new Date(moved.starts_at).getTime() === start.getTime()) return;
    const duration = moved
      ? new Date(moved.ends_at).getTime() - new Date(moved.starts_at).getTime()
      : 60 * 60_000;
    const end = new Date(start.getTime() + duration);
    const overlaps = timeBlocks.some((block) =>
      block !== moved && new Date(block.starts_at) < end && new Date(block.ends_at) > start,
    );
    const saved = moved
      ? await moveTimeBlock(moved.id, start, end)
      : await createTimeBlock({
          assignment_id: assignment?.id,
          title: assignment?.title,
          starts_at: start.toISOString(),
          ends_at: end.toISOString(),
        });
    if (!saved) toast.error(t("Something went wrong"));
    else if (overlaps) toast.warning(t("This time overlaps another study block"));
    else toast.success(moved ? t("Study block moved") : t("Study block created"));
  };

  return { dropDate, dragOver, dragLeave, drop };
}
