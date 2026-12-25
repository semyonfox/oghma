import { SETTINGS_SECTIONS } from "@/lib/settings/sections";
import { openHref } from "./open-links";

export interface Destination {
  id: string;
  title: string;
  /** translation key, when it isn't the title itself */
  titleKey?: string;
  subtitle: string;
  keywords: string;
  href?: string;
  /** things that open over any page instead of living at an address */
  action?: "focus" | "offline";
  /** left out where the person couldn't use it */
  only?: "phone" | "native" | "offline";
  /** a part of another entry, so it gives way to a page that matches as well */
  minor?: boolean;
}

export const DESTINATIONS: readonly Destination[] = [
  { id: "coursework", title: "Coursework", subtitle: "Assignments, grades and feedback", href: "/coursework", keywords: "homework essay project lab submit submission hand in rubric canvas due" },
  { id: "coursework-grades", title: "Grades", subtitle: "Coursework marks for each course", href: "/coursework?tab=grades", keywords: "marks results score percentage average breakdown", minor: true },
  { id: "coursework-feedback", title: "Feedback", subtitle: "Coursework comments from your lecturers", href: "/coursework?tab=feedback", keywords: "comments marked graded returned rubric", minor: true },
  { id: "coursework-finished", title: "Finished courses", subtitle: "Coursework from courses that are over", href: "/coursework?finished=1", keywords: "old past completed last semester year previous", minor: true },
  { id: "study-map", title: "Study map", subtitle: "Find topics, labels, and materials across modules", href: "/study-map", keywords: "syllabus tags exams exam topic progress revise learn" },
  { id: "study-map-search", title: "Search all modules", subtitle: "Study map", href: openHref("study-map", "search"), keywords: "find topic material", minor: true },
  { id: "study-map-create", title: "Add module", subtitle: "Study map", href: openHref("study-map", "create"), keywords: "new course create folder", minor: true },
  { id: "study-map-topics", title: "Topics", subtitle: "Study map, the module you had open", href: openHref("study-map", "topics"), keywords: "syllabus list approve", minor: true },
  { id: "study-map-materials", title: "Materials", subtitle: "Study map, the module you had open", href: openHref("study-map", "materials"), keywords: "files lectures slides sources list", minor: true },
  { id: "study-map-add", title: "Add materials", subtitle: "Study map, the module you had open", href: openHref("study-map", "add"), keywords: "files lectures slides sources", minor: true },
  { id: "study-map-exams", title: "Exam history", subtitle: "Study map, the module you had open", href: openHref("study-map", "exams"), keywords: "past papers old previous questions", minor: true },
  { id: "study-map-settings", title: "Module settings", subtitle: "Study map, the module you had open", href: openHref("study-map", "settings"), keywords: "rename delete module folder", minor: true },
  { id: "notes", title: "Notes", subtitle: "Open the notes workspace", href: "/notes", keywords: "markdown documents files library folders write lectures pdf slides" },
  { id: "notes-note", title: "New note", subtitle: "Notes", href: openHref("notes", "note"), keywords: "create add write blank page document", minor: true },
  { id: "notes-folder", title: "New folder", subtitle: "Notes", href: openHref("notes", "folder"), keywords: "create add directory organise", minor: true },
  { id: "notes-upload", title: "Upload files", subtitle: "Notes", href: openHref("notes", "upload"), keywords: "add pdf slides lecture document import attach", minor: true },
  { id: "notes-tags", title: "Tags", subtitle: "Notes grouped by tag instead of folder", href: openHref("notes", "tags"), keywords: "group topics labels view", minor: true },
  { id: "chat", title: "AI Chat", subtitle: "Open a new study chat", href: "/chat", keywords: "assistant ask question rag conversation explain summarise help" },
  { id: "quiz", title: "Quiz", subtitle: "Review due cards", href: "/quiz", keywords: "flashcards flash revise revision practice test study questions spaced repetition anki" },
  { id: "calendar", title: "Calendar", subtitle: "Review assignments and schedule", href: "/calendar", keywords: "planner plan due deadlines week today study time block timetable tasks todo" },
  { id: "calendar-task", title: "New Task", subtitle: "Calendar", href: openHref("calendar", "task"), keywords: "create add todo deadline reminder", minor: true },
  { id: "calendar-block", title: "Study block", subtitle: "Calendar, block out time to study", href: openHref("calendar", "block"), keywords: "new add create session time schedule", minor: true },
  { id: "calendar-exam", title: "Add exam", titleKey: "exam.add", subtitle: "Calendar", href: openHref("calendar", "exam"), keywords: "new create date test final", minor: true },
  { id: "calendar-plan", title: "Plan study time", subtitle: "Calendar, fill free time with study blocks", href: openHref("calendar", "plan"), keywords: "schedule auto revision planner timetable", minor: true },
  { id: "calendar-subscribe", title: "Calendar Subscription", subtitle: "Use these dates in your own calendar app", href: openHref("calendar", "subscribe"), keywords: "deadlines google apple outlook ical ics feed sync export phone", minor: true },
  { id: "calendar-day", title: "Day view", subtitle: "Calendar", href: openHref("calendar", "day"), keywords: "today", minor: true },
  { id: "calendar-week", title: "Week view", subtitle: "Calendar", href: openHref("calendar", "week"), keywords: "", minor: true },
  { id: "calendar-month", title: "Month view", subtitle: "Calendar", href: openHref("calendar", "month"), keywords: "", minor: true },
  { id: "calendar-list", title: "List view", subtitle: "Calendar", href: openHref("calendar", "list"), keywords: "agenda upcoming", only: "phone", minor: true },
  { id: "focus", title: "Focus", subtitle: "Start a focus timer, or go back to yours", action: "focus", keywords: "pomodoro timer session concentrate study clock countdown break" },
  { id: "offline", title: "Offline notes", subtitle: "Notes saved on this device", action: "offline", keywords: "downloaded no internet saved plane", only: "offline" },
  { id: "trash", title: "Trash", subtitle: "Restore deleted notes", href: "/notes/trash", keywords: "bin recover undo removed lost" },
  { id: "syntax-guide", title: "Syntax Guide", subtitle: "Format notes with Markdown", href: "/syntax-guide", keywords: "write table heading bold maths latex diagram code formatting cheat sheet" },
  { id: "settings", title: "Settings", subtitle: "Account, Canvas, AI, and data settings", href: "/settings", keywords: "preferences options configure" },
  ...SETTINGS_SECTIONS.flatMap((section) => [
    {
      id: `settings-${section.id}`,
      title: section.label,
      subtitle: section.subtitle,
      href: openHref("settings", section.id),
      keywords: section.keywords,
    },
    ...section.rows.map((row) => ({
      id: `settings-${row.id}`,
      title: row.label,
      subtitle: `Settings, ${section.label}`,
      href: openHref("settings", row.id),
      keywords: row.keywords,
      minor: true,
      ...("nativeOnly" in row ? { only: "native" as const } : {}),
    })),
  ]),
  { id: "contact", title: "Contact", subtitle: "Get help or report a problem", href: "/contact", keywords: "support bug broken error feedback email team" },
];

/** Opens beside the current note instead of going to a page. */
export const SIDE_PANEL_DESTINATIONS = [
  { id: "ai", title: "Ask AI beside this note", subtitle: "Open AI in the side panel", keywords: "assistant chat question side panel tab" },
  { id: "meta", title: "Note details", subtitle: "Open Details in the side panel", keywords: "metadata tags course dates info side panel tab" },
  { id: "tasks", title: "Tasks beside this note", subtitle: "Open Tasks in the side panel", keywords: "todo assignments due side panel tab" },
] as const satisfies readonly Destination[];

const FILLER = new Set("a an and are can do does for from get how i in is it make me my of on or our please see show some that the this to too turn use want what whats when where which who why with you your".split(" "));

function words(text: string): string[] {
  return text.normalize("NFD").replace(/[\p{M}'’]/gu, "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

function editDistance(a: string, b: string): number {
  let beforeLast: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        row[j] = Math.min(row[j], beforeLast[j - 2] + 1);
      }
    }
    beforeLast = last;
    last = row;
  }
  return last[b.length];
}

function similarity(typed: string, word: string): number {
  if (typed === word) return 1;
  if (word.startsWith(typed)) return typed.length >= 3 ? 0.9 : 0.5;
  if (word.length >= 4 && typed.startsWith(word)) return 0.8;
  // a wrong digit is a different thing, not a typo
  if (/\p{N}/u.test(typed)) return 0;
  const allowed = typed.length >= 8 ? 2 : typed.length >= 4 ? 1 : 0;
  return allowed && Math.abs(typed.length - word.length) <= allowed && editDistance(typed, word) <= allowed ? 0.7 : 0;
}

export function destinationTitle({ title, titleKey }: Destination, translate: (key: string) => string): string {
  return translate(titleKey ?? title);
}

export function matchDestinations(
  query: string,
  translate: (key: string) => string = (key) => key,
  destinations: readonly Destination[] = DESTINATIONS,
): Destination[] {
  const all = words(query);
  const meaningful = all.filter((word) => !FILLER.has(word));
  const typed = meaningful.length ? meaningful : all;
  if (!typed.length) return [];
  return destinations.map((destination) => {
    const titles = [words(destination.title), words(destinationTitle(destination, translate))];
    const titleWords = titles.flat();
    const fields: [string[], number][] = [
      [titleWords, 3],
      [words(destination.subtitle), 2],
      [words(destination.keywords), 2],
    ];
    let score = 0;
    let matched = 0;
    for (const word of typed) {
      const best = Math.max(0, ...fields.flatMap(([candidates, weight]) => candidates.map((candidate) => similarity(word, candidate) * weight)));
      score += best;
      if (best > 0) matched++;
    }
    if (destination.minor) score *= 0.95;
    // naming the whole thing beats sharing one word with a longer name
    if (titles.some((title) => title.every((word) => typed.some((entry) => similarity(entry, word) >= 0.7)))) score += 1;
    return { destination, score, matched };
  })
    .filter(({ matched }) => matched * 2 >= typed.length)
    .sort((a, b) => b.score - a.score)
    .map(({ destination }) => destination);
}
