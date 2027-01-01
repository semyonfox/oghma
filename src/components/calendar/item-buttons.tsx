import type { ReactNode } from "react";
import { CheckCircleIcon } from "@heroicons/react/24/solid";
import { toast } from "sonner";
import { getCelebrationOrigin, triggerCelebration } from "@/lib/celebration";
import useI18n from "@/lib/notes/hooks/use-i18n";
import useAssignmentStore from "@/lib/notes/state/assignments";
import useCalendarStore from "@/lib/notes/state/calendar";

interface DoneButtonProps {
  kind: "task" | "block";
  id: string;
  done: boolean;
  className: string;
  iconClassName: string;
  color?: string | null;
}

export function DoneButton({ kind, id, done, className, iconClassName, color }: DoneButtonProps) {
  const { t } = useI18n();
  const { toggleTimeBlockCompleted } = useCalendarStore();
  const { updateAssignment } = useAssignmentStore();
  const text = kind === "task"
    ? done
      ? { label: t("Mark as upcoming"), failed: t("Couldn’t mark the task as upcoming. Try again.") }
      : { label: t("Mark as done"), failed: t("Couldn’t mark the task done. Try again.") }
    : done
      ? { label: t("Mark incomplete"), failed: t("Couldn’t mark the study block incomplete. Try again.") }
      : { label: t("Mark complete"), failed: t("Couldn’t mark the study block complete. Try again.") };

  const toggle = async (control: HTMLElement) => {
    const origin = done ? undefined : getCelebrationOrigin(control);
    const saved = kind === "task"
      ? await updateAssignment(id, { status: done ? "upcoming" : "done" })
      : await toggleTimeBlockCompleted(id);
    if (!saved) toast.error(text.failed);
    else if (!done) void triggerCelebration("assignment", origin);
  };

  return (
    <button
      type="button"
      onClick={(event) => void toggle(event.currentTarget)}
      className={`flex shrink-0 items-center justify-center ${className}`}
      style={color ? { color } : undefined}
      aria-label={text.label}
    >
      {done ? (
        <CheckCircleIcon className={`${iconClassName} text-success-500`} aria-hidden="true" />
      ) : (
        <span className={`${iconClassName} block rounded-full border-[1.5px] border-current`} aria-hidden="true" />
      )}
    </button>
  );
}

export function DeleteBlockButton({ id, className, children }: { id: string; className: string; children: ReactNode }) {
  const { t } = useI18n();
  const { deleteTimeBlock } = useCalendarStore();
  return (
    <button
      type="button"
      onClick={async () => {
        if (!(await deleteTimeBlock(id))) toast.error(t("Couldn’t delete the study block. Try again."));
      }}
      className={className}
      aria-label={t("Delete study block")}
      title={t("Delete study block")}
    >
      {children}
    </button>
  );
}
