interface Destination {
  id: string;
  title: string;
  subtitle: string;
  href: string;
  keywords: string;
}

export const DESTINATIONS: readonly Destination[] = [
  { id: "coursework", title: "Coursework", subtitle: "Assignments, grades and feedback", href: "/coursework", keywords: "homework essay project lab marks results score submit submission hand in rubric canvas due" },
  { id: "study-map", title: "Study map", subtitle: "Find topics, labels, and materials across modules", href: "/study-map", keywords: "syllabus tags exams exam topic progress revise learn" },
  { id: "notes", title: "Notes", subtitle: "Open the notes workspace", href: "/notes", keywords: "markdown documents files library folders write lectures pdf slides" },
  { id: "chat", title: "AI Chat", subtitle: "Open a new study chat", href: "/chat", keywords: "assistant ask question rag conversation explain summarise help" },
  { id: "quiz", title: "Quiz", subtitle: "Review due cards", href: "/quiz", keywords: "flashcards flash revise revision practice test study questions spaced repetition anki" },
  { id: "calendar", title: "Calendar", subtitle: "Review assignments and schedule", href: "/calendar", keywords: "planner plan due deadlines week today study time block timetable tasks todo" },
  { id: "trash", title: "Trash", subtitle: "Restore deleted notes", href: "/notes/trash", keywords: "bin recover undo removed lost" },
  { id: "syntax-guide", title: "Syntax Guide", subtitle: "Format notes with Markdown", href: "/syntax-guide", keywords: "write table heading bold maths latex diagram code formatting cheat sheet" },
  { id: "settings", title: "Settings", subtitle: "Account, Canvas, AI, and data settings", href: "/settings", keywords: "preferences options configure" },
  { id: "settings-ai", title: "AI Settings", subtitle: "Model and Canvas access controls", href: "/settings#ai", keywords: "provider chat permission openrouter key" },
  { id: "settings-canvas", title: "Canvas", subtitle: "Connect and import Canvas courses", href: "/settings#canvas", keywords: "lms token sync link university modules" },
  { id: "settings-editor", title: "Editor & Theme", subtitle: "Theme and editor preferences", href: "/settings#editor", keywords: "appearance dark light mode colour color width narrow wide font" },
  { id: "settings-account", title: "Account", subtitle: "Profile and account details", href: "/settings#account", keywords: "email name language timezone picture avatar sign out log out" },
  { id: "settings-password", title: "Password", subtitle: "Change your password", href: "/settings#password", keywords: "security login reset forgot" },
  { id: "settings-courses", title: "Course visibility", subtitle: "Show, hide or archive courses", href: "/settings#course-visibility", keywords: "modules old past semester year remove" },
  { id: "settings-privacy", title: "Privacy", subtitle: "Choose what usage data is collected", href: "/settings#privacy", keywords: "tracking analytics telemetry personal" },
  { id: "settings-data", title: "Data & Export", subtitle: "Import or export your notes", href: "/settings#data", keywords: "download backup upload zip obsidian vault save copy" },
  { id: "settings-danger", title: "Danger Zone", subtitle: "Delete your account or clear your notes", href: "/settings#danger", keywords: "remove close wipe erase everything vault" },
  { id: "contact", title: "Contact", subtitle: "Get help or report a problem", href: "/contact", keywords: "support bug broken error feedback email team" },
];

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
  const allowed = typed.length >= 8 ? 2 : typed.length >= 4 ? 1 : 0;
  return allowed && Math.abs(typed.length - word.length) <= allowed && editDistance(typed, word) <= allowed ? 0.7 : 0;
}

export function matchDestinations(query: string, translate: (key: string) => string = (key) => key): Destination[] {
  const all = words(query);
  const meaningful = all.filter((word) => !FILLER.has(word));
  const typed = meaningful.length ? meaningful : all;
  if (!typed.length) return [];
  return DESTINATIONS.map((destination) => {
    const fields: [string[], number][] = [
      [words(`${destination.title} ${translate(destination.title)}`), 3],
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
    return { destination, score, matched };
  })
    .filter(({ matched }) => matched * 2 >= typed.length)
    .sort((a, b) => b.score - a.score)
    .map(({ destination }) => destination);
}
