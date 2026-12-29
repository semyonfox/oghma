import type { ComponentType, SVGProps } from "react";
import {
  AcademicCapIcon,
  ArchiveBoxIcon,
  ArrowDownTrayIcon,
  ExclamationTriangleIcon,
  KeyIcon,
  ShieldCheckIcon,
  SparklesIcon,
  SwatchIcon,
  UserCircleIcon,
} from "@heroicons/react/24/outline";

interface SettingsRow {
  id: string;
  label: string;
  keywords: string;
  nativeOnly?: boolean;
}

interface SettingsSection {
  id: string;
  label: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  subtitle: string;
  keywords: string;
  rows: readonly SettingsRow[];
}

// the settings page and Ctrl K both read this, so a row can't be on one and missing from the other
export const SETTINGS_SECTIONS = [
  {
    id: "account", label: "Account", icon: UserCircleIcon, subtitle: "Profile and account details", keywords: "edit profile personal information details me",
    rows: [
      { id: "avatar", label: "Change avatar", keywords: "profile picture photo image icon" },
      { id: "name", label: "First name", keywords: "change edit last surname rename display called" },
      { id: "email", label: "Email address", keywords: "mail login" },
      { id: "timezone", label: "Timezone", keywords: "time zone clock hours location" },
      { id: "language", label: "Language", keywords: "translate locale irish gaeilge english spanish french german" },
      { id: "updates", label: "Check for updates", keywords: "version upgrade new release app", nativeOnly: true },
      { id: "sign-out", label: "Sign out", keywords: "log out logout leave exit switch account" },
      { id: "sign-out-everywhere", label: "Sign out everywhere", keywords: "log out logout all devices sessions lost phone stolen" },
    ],
  },
  {
    id: "editor", label: "Editor & Theme", icon: SwatchIcon, subtitle: "Theme and editor preferences", keywords: "appearance look display",
    rows: [
      { id: "theme", label: "Theme", keywords: "appearance dark light mode night black white colour color system" },
      { id: "editor-width", label: "Editor Width", keywords: "narrow wide page margins wider full" },
    ],
  },
  { id: "password", label: "Password", icon: KeyIcon, subtitle: "Change your password", keywords: "security login reset forgot", rows: [] },
  { id: "canvas", label: "Canvas", icon: AcademicCapIcon, subtitle: "Connect and import Canvas courses", keywords: "lms token sync link university modules disconnect", rows: [] },
  {
    id: "ai", label: "AI Settings", icon: SparklesIcon, subtitle: "Model and Canvas access controls", keywords: "provider chat permission assistant",
    rows: [
      { id: "ai-model", label: "AI service", keywords: "ai model gpt claude which version switch" },
      { id: "ai-keys", label: "Your own AI keys", keywords: "byok api key openrouter anthropic claude openai gpt own credits token billing" },
      { id: "canvas-in-chat", label: "Canvas In Chat", keywords: "ai access permission grades courses allow" },
    ],
  },
  { id: "course-visibility", label: "Course visibility", icon: ArchiveBoxIcon, subtitle: "Show, hide or archive courses", keywords: "modules old past semester year remove", rows: [] },
  { id: "privacy", label: "Privacy", icon: ShieldCheckIcon, subtitle: "Choose what usage data is collected", keywords: "tracking analytics telemetry personal", rows: [] },
  {
    id: "data", label: "Data & Export", icon: ArrowDownTrayIcon, subtitle: "Import or export your notes", keywords: "transfer move",
    rows: [
      { id: "import", label: "Import Notes", keywords: "upload zip obsidian vault bring notion" },
      { id: "export", label: "Export Notes", keywords: "download backup zip save copy archive" },
    ],
  },
  {
    id: "danger", label: "Danger Zone", icon: ExclamationTriangleIcon, subtitle: "Delete your account or clear your notes", keywords: "irreversible",
    rows: [
      { id: "clear-vault", label: "Clear vault", keywords: "delete all notes wipe erase everything remove empty" },
      { id: "delete-account", label: "Delete account", keywords: "remove close cancel wipe erase my leave" },
    ],
  },
] as const satisfies readonly SettingsSection[];

export type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number]["id"];
export type SettingsRowId = (typeof SETTINGS_SECTIONS)[number]["rows"][number]["id"];

/** marks the element a ?open= link scrolls to and focuses */
export function settingRow(id: SettingsRowId) {
  return { "data-setting": id, tabIndex: -1 };
}
