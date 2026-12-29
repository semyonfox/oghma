"use client";

import { Menu, MenuItems } from "@/components/navigation/swipe-popups";

import type { ComponentType, SVGProps } from "react";
import { MenuButton, MenuItem } from "@headlessui/react";
import {
  AcademicCapIcon,
  CalendarDaysIcon,
  CheckCircleIcon,
  ClipboardDocumentListIcon,
  ClockIcon,
  EllipsisHorizontalIcon,
  LinkIcon,
  PlusIcon,
} from "@heroicons/react/24/outline";
import useI18n from "@/lib/notes/hooks/use-i18n";

export type AddKind = "task" | "block" | "exam";

interface Item {
  label: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  onClick: () => void;
}

function Items({ items }: { items: Item[] }) {
  return (
    <MenuItems
      anchor="bottom end"
      className="z-[60] w-60 rounded-radius-lg border border-border-subtle bg-surface-overlay p-1 text-sm text-text shadow-float [--anchor-gap:8px] [--anchor-padding:8px] focus:outline-none"
    >
      {items.map(({ label, icon: Icon, onClick }) => (
        <MenuItem key={label}>
          <button
            type="button"
            onClick={onClick}
            className="flex min-h-11 w-full items-center gap-2.5 rounded-radius-sm px-2.5 text-left data-[focus]:bg-subtle-hover lg:min-h-9"
          >
            <Icon className="h-4 w-4 shrink-0 text-text-tertiary" aria-hidden="true" />
            {label}
          </button>
        </MenuItem>
      ))}
    </MenuItems>
  );
}

export default function AddMenu({ onAdd }: { onAdd: (kind: AddKind) => void }) {
  const { t } = useI18n();
  return (
    <Menu>
      <MenuButton className="flex h-11 min-w-11 items-center justify-center gap-1.5 rounded-radius-md bg-action text-xs font-semibold text-on-action transition-colors hover:bg-action-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 lg:h-8 lg:px-3">
        <PlusIcon className="h-5 w-5 lg:h-4 lg:w-4" aria-hidden="true" />
        <span className="max-lg:sr-only">{t("Add")}</span>
      </MenuButton>
      <Items
        items={[
          { label: t("Task"), icon: CheckCircleIcon, onClick: () => onAdd("task") },
          { label: t("Study block"), icon: ClockIcon, onClick: () => onAdd("block") },
          { label: t("Exam"), icon: AcademicCapIcon, onClick: () => onAdd("exam") },
        ]}
      />
    </Menu>
  );
}

/** phones keep everything but the view switch in the header, so the calendar gets the space */
export function PhoneCalendarMenu(props: {
  onToday: () => void;
  onOpenTasks: () => void;
  onPlanStudy: () => void;
  onSubscribe: () => void;
}) {
  const { t } = useI18n();
  return (
    <Menu>
      <MenuButton
        aria-label={t("Calendar options")}
        className="flex h-11 w-11 items-center justify-center rounded-radius-md text-text-secondary hover:bg-subtle hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
      >
        <EllipsisHorizontalIcon className="h-6 w-6" aria-hidden="true" />
      </MenuButton>
      <Items
        items={[
          { label: t("Today"), icon: CalendarDaysIcon, onClick: props.onToday },
          { label: t("Tasks"), icon: ClipboardDocumentListIcon, onClick: props.onOpenTasks },
          { label: t("Plan study time"), icon: ClockIcon, onClick: props.onPlanStudy },
          { label: t("Use these dates in your own calendar app"), icon: LinkIcon, onClick: props.onSubscribe },
        ]}
      />
    </Menu>
  );
}
