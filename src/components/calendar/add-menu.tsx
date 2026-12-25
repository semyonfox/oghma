"use client";

import { Menu, MenuButton, MenuItem, MenuItems } from "@headlessui/react";
import { AcademicCapIcon, CheckCircleIcon, ClockIcon, PlusIcon } from "@heroicons/react/24/outline";
import useI18n from "@/lib/notes/hooks/use-i18n";

export type AddKind = "task" | "block" | "exam";

const KINDS = [
  { kind: "task", label: "Task", icon: CheckCircleIcon },
  { kind: "block", label: "Study block", icon: ClockIcon },
  { kind: "exam", label: "Exam", icon: AcademicCapIcon },
] as const;

export default function AddMenu({ onAdd }: { onAdd: (kind: AddKind) => void }) {
  const { t } = useI18n();
  return (
    <Menu>
      <MenuButton className="flex h-11 items-center gap-1.5 rounded-radius-md bg-action px-3 text-sm font-semibold text-on-action transition-colors hover:bg-action-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 lg:h-8 lg:text-xs">
        <PlusIcon className="h-4 w-4" aria-hidden="true" />
        {t("Add")}
      </MenuButton>
      <MenuItems
        anchor="bottom end"
        className="z-[60] w-52 rounded-radius-lg border border-border-subtle bg-surface-overlay p-1 text-sm text-text shadow-float [--anchor-gap:8px] [--anchor-padding:8px] focus:outline-none"
      >
        {KINDS.map(({ kind, label, icon: Icon }) => (
          <MenuItem key={kind}>
            <button
              type="button"
              onClick={() => onAdd(kind)}
              className="flex min-h-11 w-full items-center gap-2.5 rounded-radius-sm px-2.5 text-left data-[focus]:bg-subtle-hover lg:min-h-9"
            >
              <Icon className="h-4 w-4 shrink-0 text-text-tertiary" aria-hidden="true" />
              {t(label)}
            </button>
          </MenuItem>
        ))}
      </MenuItems>
    </Menu>
  );
}
