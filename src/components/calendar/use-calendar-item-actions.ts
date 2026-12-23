import { toast } from "sonner";
import { getCelebrationOrigin, triggerCelebration } from "@/lib/celebration";
import useI18n from "@/lib/notes/hooks/use-i18n";
import useAssignmentStore from "@/lib/notes/state/assignments";
import useCalendarStore from "@/lib/notes/state/calendar";

/** tick, untick and delete for the tasks and study blocks every calendar view shows */
export default function useCalendarItemActions() {
  const { t } = useI18n();
  const { deleteTimeBlock, toggleTimeBlockCompleted } = useCalendarStore();
  const { updateAssignment } = useAssignmentStore();

  const toggleBlock = async (
    id: string,
    completed: boolean,
    control: HTMLElement,
  ) => {
    const origin = completed ? undefined : getCelebrationOrigin(control);
    if (!(await toggleTimeBlockCompleted(id))) {
      toast.error(completed
        ? t("Couldn’t mark the study block incomplete. Try again.")
        : t("Couldn’t mark the study block complete. Try again."));
      return;
    }
    if (!completed) void triggerCelebration("assignment", origin);
  };

  const deleteBlock = async (id: string) => {
    if (!(await deleteTimeBlock(id))) {
      toast.error(t("Couldn’t delete the study block. Try again."));
    }
  };

  const toggleAssignment = async (
    id: string,
    completed: boolean,
    control: HTMLElement,
  ) => {
    const origin = completed ? undefined : getCelebrationOrigin(control);
    const updated = await updateAssignment(id, {
      status: completed ? "upcoming" : "done",
    });
    if (!updated) {
      toast.error(completed
        ? t("Couldn’t mark the task as upcoming. Try again.")
        : t("Couldn’t mark the task done. Try again."));
      return;
    }
    if (!completed) void triggerCelebration("assignment", origin);
  };

  return { toggleBlock, deleteBlock, toggleAssignment };
}
