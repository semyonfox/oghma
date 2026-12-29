"use client";

import { Menu, MenuItems } from "@/components/navigation/swipe-popups";

import { useState } from "react";
import { Dialog, DialogBackdrop, DialogPanel, DialogTitle, MenuButton, MenuItem } from "@headlessui/react";
import {
  CalendarDaysIcon,
  EllipsisHorizontalIcon,
  PencilSquareIcon,
  PlayIcon,
  TrashIcon,
} from "@heroicons/react/24/outline";
import { toast } from "sonner";
import useI18n from "@/lib/notes/hooks/use-i18n";
import useAssignmentStore, { type Assignment } from "@/lib/notes/state/assignments";
import usePomodoroStore from "@/lib/notes/state/pomodoro";

interface TaskMenuProps {
  assignment: Assignment;
  buttonClassName: string;
  onEdit: () => void;
  onSchedule: () => void;
}

export default function TaskMenu({ assignment, buttonClassName, onEdit, onSchedule }: TaskMenuProps) {
  const { t } = useI18n();
  const { deleteAssignment } = useAssignmentStore();
  const pomodoroStart = usePomodoroStore((state) => state.start);
  const [confirming, setConfirming] = useState(false);
  // canvas owns its own tasks and the server refuses to delete them
  const own = assignment.source === "manual";
  const actions = [
    ...(own ? [{ label: t("Edit task"), icon: PencilSquareIcon, run: onEdit }] : []),
    { label: t("Add study block"), icon: CalendarDaysIcon, run: onSchedule },
    ...(assignment.status === "done" ? [] : [{
      label: t("Start Focus"),
      icon: PlayIcon,
      run: () => void pomodoroStart({
        assignmentId: assignment.id,
        assignmentTitle: assignment.title,
        courseName: assignment.course_name ?? undefined,
        courseColor: assignment.course_color ?? undefined,
      }),
    }]),
    ...(own ? [{ label: t("Delete"), icon: TrashIcon, run: () => setConfirming(true) }] : []),
  ];

  const remove = async () => {
    setConfirming(false);
    if (await deleteAssignment(assignment.id)) toast.success(t("Task deleted"));
    else toast.error(t("Couldn’t delete the task. Try again."));
  };

  return (
    <>
      <Menu>
        <MenuButton
          className={`relative z-20 flex ${buttonClassName} shrink-0 items-center justify-center rounded-radius-md text-text-tertiary transition-colors hover:bg-subtle hover:text-text focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50`}
          aria-label={t("Actions for {title}", { title: assignment.title })}
        >
          <EllipsisHorizontalIcon className="h-5 w-5" aria-hidden="true" />
        </MenuButton>
        <MenuItems
          anchor="bottom end"
          className="z-[80] w-52 rounded-radius-lg border border-border-subtle bg-surface-overlay p-1 text-sm text-text shadow-float [--anchor-gap:4px] [--anchor-padding:8px] focus:outline-none"
        >
          {actions.map(({ label, icon: Icon, run }) => (
            <MenuItem key={label}>
              <button
                type="button"
                onClick={run}
                className={`flex min-h-11 w-full items-center gap-2.5 rounded-radius-sm px-2.5 text-left data-[focus]:bg-subtle-hover lg:min-h-9 ${Icon === TrashIcon ? "text-error-700 dark:text-error-400" : ""}`}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                {label}
              </button>
            </MenuItem>
          ))}
        </MenuItems>
      </Menu>
      <Dialog open={confirming} onClose={() => setConfirming(false)} role="alertdialog" className="relative z-[90]">
        <DialogBackdrop className="fixed inset-0 bg-black/50" />
        <div className="fixed inset-0 flex items-center justify-center p-4">
          <DialogPanel className="w-full max-w-sm rounded-radius-lg border border-border-subtle bg-surface-overlay p-5 shadow-xl">
            <DialogTitle className="text-base font-semibold text-text">{t("Delete this task?")}</DialogTitle>
            <p className="mt-2 break-words text-sm text-text-secondary">
              {t("“{title}” will be gone for good.", { title: assignment.title })}
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" autoFocus onClick={() => setConfirming(false)} className="min-h-11 rounded-radius-md px-3 text-sm font-medium text-text-secondary hover:bg-subtle lg:min-h-9">
                {t("Cancel")}
              </button>
              <button
                type="button"
                onClick={() => void remove()}
                className="min-h-11 rounded-radius-md bg-error-600 px-3 text-sm font-medium text-white hover:bg-error-700 lg:min-h-9"
              >
                {t("Delete")}
              </button>
            </div>
          </DialogPanel>
        </div>
      </Dialog>
    </>
  );
}
