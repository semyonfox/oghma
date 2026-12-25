import { SETTINGS_SECTIONS, type SettingsRowId, type SettingsSectionId } from "@/lib/settings/sections";

/** what a ?open= link can open on each page, which each page handles through OpenFromLink */
export const OPEN_LINKS = {
  calendar: ["task", "block", "exam", "plan", "subscribe", "day", "week", "month", "list"],
  notes: ["note", "folder", "upload", "tags"],
  "study-map": ["topics", "materials", "exams", "add", "settings", "search", "create"],
  settings: SETTINGS_SECTIONS.flatMap((section): (SettingsSectionId | SettingsRowId)[] => [
    section.id,
    ...section.rows.map((row) => row.id),
  ]),
} as const;

export type OpenPage = keyof typeof OPEN_LINKS;
export type OpenName<P extends OpenPage> = (typeof OPEN_LINKS)[P][number];

export function openHref<P extends OpenPage>(page: P, name: OpenName<P>): string {
  return `/${page}?open=${name}`;
}
