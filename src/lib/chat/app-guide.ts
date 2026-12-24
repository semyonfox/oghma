import { canvasContentEnabled } from "@/lib/canvas/content-policy";
import { Locale } from "@/locales";

export const APP_GUIDE_TOPIC_IDS = [
  "getting-started",
  "notes-and-folders",
  "canvas",
  "coursework",
  "ai-chat",
  "search-and-sources",
  "quizzes-and-flashcards",
  "calendar-and-focus",
  "settings-and-account",
  "troubleshooting",
  "capabilities-and-limits",
] as const;

export type AppGuideTopicId = (typeof APP_GUIDE_TOPIC_IDS)[number];

export const SUGGESTED_APP_HELP_PROMPTS = [
  "What does Canvas import include?",
  "Can OghmaNotes make flashcards and quizzes?",
  "Can I integrate Canvas deadlines?",
] as const;

export interface AppGuideTopic {
  id: AppGuideTopicId;
  title: string;
  summary: string;
  routes: string[];
  keywords: string[];
  steps: string[];
  tips: string[];
  limitations: string[];
}

export const APP_GUIDE_TOPICS: readonly AppGuideTopic[] = [
  {
    id: "getting-started",
    title: "Getting started",
    summary: canvasContentEnabled() ? "Connect Canvas, bring in a course, and start working with its material." : "Connect Canvas for deadlines and start writing your own notes.",
    routes: ["/settings#canvas", "/notes", "/chat"],
    keywords: ["start", "begin", "new user", "tour", "first", "setup", "onboarding"],
    steps: [
      "Open Settings → Canvas and find your school, or enter the Canvas address you use to sign in.",
      "Create an access token in Canvas under Account → Settings → Approved Integrations. Set an expiration date and time, then paste the token into OghmaNotes' API Token field.",
      ...(canvasContentEnabled() ? ["Connect Canvas, choose your courses, and start the import. The course list scrolls, and Select all is available."] : ["Connect Canvas to sync deadlines. Course content import is paused."]),
      ...(canvasContentEnabled() ? ["Open an imported PDF and its extracted note when ready, then add your own notes or ask Chat about the material."] : ["Write your own notes or upload study material."]),
      "To group files by topic, open the View menu above your files and pick Tags. Topics appear once a study map has sorted the course.",
    ],
    tips: canvasContentEnabled() ? ["Try one current course first. You can add more courses later."] : [],
    limitations: canvasContentEnabled() ? ["The import continues in the background. PDF text may take longer to appear in notes, search, and chat."] : ["Canvas content import is paused. Deadlines still sync."],
  },
  {
    id: "notes-and-folders",
    title: "Notes and folders",
    summary: "Write Markdown notes, arrange them in folders, and keep course material together.",
    routes: ["/notes", "/syntax-guide"],
    keywords: ["note", "folder", "markdown", "editor", "write", "rename", "move", "organise", "organize", "syntax"],
    steps: [
      "Open Notes and use the sidebar controls to create a note or folder.",
      "Select a note to edit it. Use the heading menu for structure, / for blocks and [[ to link a note. In a narrow pane, open Format or Insert for more tools.",
      "Use folders to group related lectures, readings, and imported course files.",
      "Open the Markdown syntax guide when you need formatting examples.",
    ],
    tips: ["The chat can create, rename, and move notes when you ask it clearly and provide the destination when needed."],
    limitations: ["The chat cannot safely infer which similarly named folder you mean; clarify the course or folder when ambiguous."],
  },
  {
    id: "canvas",
    title: "Canvas connection and import",
    summary: canvasContentEnabled() ? "Connect Canvas from Settings, choose courses, and import supported course material." : "Connect Canvas from Settings to sync deadlines. Content import is paused.",
    routes: ["/settings#canvas"],
    keywords: ["canvas", "import", "sync", "course", "module", "token", "lecture slides", "lms"],
    steps: [
      "Open Settings → Canvas.",
      "Enter your Canvas URL and API token using the on-screen token instructions.",
      ...(canvasContentEnabled() ? ["Choose the courses you want OghmaNotes to import and start the import."] : ["Deadlines still sync while course content import is paused."]),
      ...(canvasContentEnabled() ? ["Keep the imported material organised by course, then ask chat questions grounded in those notes."] : []),
    ],
    tips: canvasContentEnabled() ? ["Canvas access for AI Chat is controlled separately in AI Settings and uses server-side tools when enabled."] : [],
    limitations: [
      "Never paste a Canvas API token into chat; enter it only in the Canvas connection form.",
      "Canvas permissions and course restrictions still apply, and some files may require OCR or may fail extraction.",
    ],
  },
  {
    id: "coursework",
    title: "Assignments, grades and feedback",
    summary: "Check deadlines and released marks, try different scores and submit work to Canvas.",
    routes: ["/coursework", "/coursework?tab=grades", "/coursework?tab=feedback"],
    keywords: ["coursework", "assignment", "submit", "submission", "hand in", "resubmit", "grade", "mark", "score", "what-if", "feedback", "rubric"],
    steps: [
      "Open Coursework from the sidebar or More on mobile. Select a course to see all its assignments, including those without a due date.",
      "Open an assignment and check Due and Available until. Choose Submit, prepare your files, text or website link, then select Review submission.",
      "Check the content before choosing Confirm submission. Keep the Canvas receipt. If confirmation is missing, check Attempts and Canvas before trying again.",
      "In Grades, select a course and Try what-if scores. Set a target for one assignment or All remaining work. Canvas stays unchanged.",
      "Open Feedback for comments, rubric marks and a linked revision note.",
    ],
    tips: ["Text and link drafts stay on the current device. Choose files again after closing the assignment."],
    limitations: [
      "Marking a task done updates the tracker only. Use Canvas directly for quizzes, group work, pledges and external tools.",
      "Canvas controls which marks are visible. Check Canvas for the total when the grading rules prevent a reliable estimate.",
    ],
  },
  {
    id: "ai-chat",
    title: "AI Chat",
    summary: "Ask questions, scope them to study material, and inspect sources and tool activity.",
    routes: ["/chat", "/settings#ai"],
    keywords: ["chat", "assistant", "use notes", "thinking", "context", "attach", "conversation", "model", "rag"],
    steps: [
      "Open AI Chat for a full conversation, or use the compact assistant beside a note for local context.",
      "Attach notes or folders when the answer should focus on specific material.",
      "Leave Use notes on for grounded note retrieval; turn it off for a general-knowledge answer that does not need your library.",
      "Use Thinking for harder questions and turn it off when a direct, lower-token answer is enough.",
      "Check cited sources and the activity panel instead of assuming every generated claim is correct.",
    ],
    tips: ["Name the course, lecture, or attached note and describe the output you want, such as a recap, comparison, or practice questions."],
    limitations: ["AI answers can be wrong. Verify important academic requirements against the original course material."],
  },
  {
    id: "search-and-sources",
    title: "Search, scope, and sources",
    summary: "Help chat find the right passage and understand why a source may be missing.",
    routes: ["/notes", "/chat"],
    keywords: ["search", "source", "citation", "find", "missing", "scope", "exact", "semantic", "pdf"],
    steps: [
      "Attach the relevant note or folder to narrow a chat session.",
      "Use a distinctive phrase, formula, lecturer name, or topic in your question.",
      "If a scoped search finds nothing, ask chat to search the full library.",
      "Open the cited note to verify the answer in its original context.",
    ],
    tips: ["Exact terms help with names and formulas; descriptive questions help semantic search find conceptually related passages."],
    limitations: ["Unprocessed, restricted, or unsuccessfully extracted files cannot provide searchable text."],
  },
  {
    id: "quizzes-and-flashcards",
    title: "Quizzes and flashcards",
    summary: "Turn course material into practice questions and spaced-repetition review.",
    routes: ["/quiz"],
    keywords: ["quiz", "question", "flashcard", "flash card", "deck", "review", "spaced repetition", "practice"],
    steps: [
      "Open Quizzes and choose the course material you want to practise.",
      "Generate or answer study questions, then review weak areas in the source notes.",
      "Use flashcard review regularly so spaced repetition can schedule cards over time.",
    ],
    tips: ["Use a focused course or topic rather than generating practice from an entire mixed library."],
    limitations: ["Generated questions and answers may contain mistakes; check them against cited course material."],
  },
  {
    id: "calendar-and-focus",
    title: "Calendar and focus",
    summary: "Plan coursework with assignments, time blocks, Pomodoro tracking, and a focus timer.",
    routes: ["/calendar"],
    keywords: ["calendar", "schedule", "plan", "time block", "pomodoro", "focus", "deadline", "due", "study block"],
    steps: [
      "Open Calendar to see assignments and scheduled study blocks.",
      "Create a time block with a start and end time, optionally linked to an assignment.",
      "Use the focus timer while studying. Finished sessions count towards the assignment, and a study block is ticked once they cover it. You can also tick it yourself.",
    ],
    tips: ["The chat can inspect, create, and complete time blocks when you give it clear dates and times."],
    limitations: ["A calendar time block is different from a note; ask to schedule study rather than save written content."],
  },
  {
    id: "settings-and-account",
    title: "Settings and account",
    summary: "Manage Canvas, AI access, imports, appearance, data, and account options.",
    routes: ["/settings", "/settings#canvas", "/settings#ai"],
    keywords: ["setting", "account", "language", "theme", "privacy", "export", "delete", "password", "ai access", "permission"],
    steps: [
      "Open Settings and choose the relevant section.",
      "Use Canvas settings for the LMS connection and imports.",
      "Use AI settings to control whether chat may access connected Canvas data.",
      "Review account and data controls carefully before destructive actions.",
    ],
    tips: ["Use the Contact page if an account or data-recovery option is not available in Settings."],
    limitations: ["The guide does not claim that deleted account data can be automatically recovered; contact support for the current recovery path."],
  },
  {
    id: "troubleshooting",
    title: "Troubleshooting",
    summary: "Resolve common import, source, chat, and Canvas problems.",
    routes: ["/settings#canvas", "/chat", "/contact"],
    keywords: ["problem", "error", "failed", "stuck", "not working", "cannot", "can't", "troubleshoot", "support"],
    steps: [
      "Check the visible error or import status and retry only after it has stopped running.",
      "For missing chat sources, confirm the material imported successfully and attach the relevant note or folder.",
      "For Canvas failures, check the Canvas URL, token, permissions, and selected courses in Settings.",
      "If generation was interrupted, reopen the conversation and use its resume or retry path when offered.",
      "Use Contact when the app does not provide a safe self-service recovery step.",
    ],
    tips: ["Include the screen, course, and visible error message when contacting support, but never include passwords or API tokens."],
    limitations: ["This guide cannot inspect deployment health or repair an account by itself."],
  },
  {
    id: "capabilities-and-limits",
    title: "Capabilities and limits",
    summary: "What OghmaNotes can do today and where human verification is required.",
    routes: ["/notes", "/chat", "/coursework", "/quiz", "/calendar", "/settings"],
    keywords: ["can you", "can it", "capability", "feature", "limit", "supported", "do you have", "what can"],
    steps: [
      "Use Notes for writing, folders, imports, and source material.",
      "Use Coursework for assignments, grades, feedback and Canvas submissions.",
      "Use AI Chat for cited questions, summaries, note actions, planning actions, and permitted Canvas actions.",
      "Use Quizzes and flashcards for practice, and Calendar for coursework planning and focus sessions.",
    ],
    tips: ["Ask about one intended outcome and the guide will point to the relevant workflow."],
    limitations: [
      "Discovery does not grant permission: account, Canvas, and user-data boundaries still apply.",
      "Do not rely on AI output as the authoritative source for deadlines, grading rules, or academic requirements.",
    ],
  },
] as const;

const TOPICS_BY_ID = new Map(APP_GUIDE_TOPICS.map((topic) => [topic.id, topic]));

const GETTING_STARTED_GUIDE = `# Getting Started

Connect Canvas to bring your courses into OghmaNotes. Start with one course you are using now; you can add more later.

## Connect Canvas

1. [Open Canvas settings](/settings#canvas). Search for your school. If it is not listed, enter the Canvas address you normally use to sign in.
2. In Canvas, open **Account → Settings**. Scroll to **Approved Integrations** and choose **Add New Access Token**. Name it OghmaNotes, then set an expiration date and time for how long you plan to use this connection. Canvas limits student tokens to 30 days. Choose **Generate Token**.
3. Under **Access Token Details**, copy the whole long code. It may contain letters, numbers, and symbols. Back in OghmaNotes, paste it into **API Token** and choose **Connect Canvas**. The school field is for your Canvas site, not the code or your email. When the token expires, you will need to connect again with a new one.

## Bring in a course

Choose the courses you want to import. Scroll the list to see them all, or use **Select all**. The import runs in the background, so you can leave the page while it works. A PDF may appear before its text is ready in search or chat.

## Group your files by topic

Your files arrive in the folders Canvas had them in. Open the View menu above your files and pick **Tags** to see them grouped by topic instead. Topics appear once a study map has sorted the course, and your own #tags sit at the top.

## Try it with a note

Open an imported PDF in Notes. When its extracted note is ready, open it beside the PDF, correct anything the extraction missed, and add your own explanation. You can then ask Chat a question about that note.

This is your note too. Edit or remove these instructions whenever you like.`;

function renderTopic(topic: AppGuideTopic): string {
  if (topic.id === "getting-started") return GETTING_STARTED_GUIDE;

  const section = (title: string, entries: string[]) =>
    entries.length > 0
      ? `\n\n${title}:\n${entries.map((entry) => `- ${entry}`).join("\n")}`
      : "";

  return [
    `# ${topic.title}`,
    topic.summary,
    section("Open", topic.routes),
    section("Steps", topic.steps),
    section("Tips", topic.tips),
    section("Limits", topic.limitations),
  ].join("");
}

export function findAppGuideTopic(question: string): AppGuideTopic | null {
  const normalized = question.trim().toLowerCase();
  if (!normalized) return null;

  let best: { topic: AppGuideTopic; score: number } | null = null;
  for (const topic of APP_GUIDE_TOPICS) {
    const candidates = [topic.id.replaceAll("-", " "), topic.title.toLowerCase(), ...topic.keywords];
    const score = candidates.reduce(
      (total, candidate) => total + (normalized.includes(candidate.toLowerCase()) ? candidate.length : 0),
      0,
    );
    if (score > 0 && (!best || score > best.score)) best = { topic, score };
  }
  return best?.topic ?? null;
}

export function getAppGuide(input: { topic?: AppGuideTopicId; question?: string } = {}): {
  matchedTopic: AppGuideTopicId | null;
  guide: string;
  availableTopics: { id: AppGuideTopicId; title: string }[];
} {
  const selected = input.topic
    ? TOPICS_BY_ID.get(input.topic) ?? null
    : input.question
      ? findAppGuideTopic(input.question)
      : null;

  return {
    matchedTopic: selected?.id ?? null,
    guide: selected
      ? renderTopic(selected)
      : "# OghmaNotes app guide\nAsk about getting started, notes, Canvas, AI Chat, search and sources, quizzes and flashcards, calendar and focus, settings, troubleshooting, or current capabilities.",
    availableTopics: APP_GUIDE_TOPICS.map(({ id, title }) => ({ id, title })),
  };
}

export function gettingStartedNoteTitle(locale: Locale): string {
  return locale === Locale.de_DE ? "Erste Schritte" : "Getting Started";
}

export function renderGettingStartedNote(locale: Locale = Locale.EN): string {
  if (locale === Locale.de_DE && !canvasContentEnabled()) {
    return "# Erste Schritte\n\nVerbinden Sie Canvas unter [Einstellungen → Canvas](/settings#canvas), um Fristen zu synchronisieren. Der Import von Kursinhalten ist pausiert. Schreiben Sie eigene Notizen oder laden Sie Lernmaterial hoch.";
  }
  if (locale === Locale.de_DE) {
    return `# Erste Schritte

Verbinden Sie Canvas, damit Ihre Kurse in OghmaNotes erscheinen. Beginnen Sie mit einem Kurs, den Sie gerade nutzen. Weitere Kurse können Sie später hinzufügen.

## Canvas verbinden

1. Öffnen Sie [Einstellungen → Canvas](/settings#canvas). Suchen Sie Ihre Schule oder Hochschule. Wenn sie nicht angezeigt wird, geben Sie die Canvas-Adresse ein, mit der Sie sich normalerweise anmelden.
2. Öffnen Sie in Canvas **Konto → Einstellungen**. Scrollen Sie zu **Genehmigte Integrationen** und wählen Sie **Neues Zugriffstoken hinzufügen**. Geben Sie dem Token den Namen OghmaNotes. Legen Sie Ablaufdatum und Uhrzeit für Ihre geplante Nutzung fest. Canvas begrenzt Tokens für Studierende auf 30 Tage. Wählen Sie **Token generieren**.
3. Kopieren Sie unter **Zugriffstoken-Details** den gesamten langen Code. Er kann Buchstaben, Zahlen und Sonderzeichen enthalten. Fügen Sie ihn in OghmaNotes in **API-Token** ein und wählen Sie **Canvas verbinden**. Das Feld für die Schule ist für Ihre Canvas-Seite gedacht, nicht für den Code oder Ihre E-Mail-Adresse. Wenn das Token abläuft, müssen Sie sich mit einem neuen erneut verbinden.

## Einen Kurs importieren

Wählen Sie die Kurse aus, die Sie brauchen. Scrollen Sie in der Liste, um alle Kurse zu sehen, oder nutzen Sie **Alles auswählen**. Der Import läuft im Hintergrund weiter. Eine PDF-Datei kann schon sichtbar sein, bevor ihr Text in der Suche oder im Chat verfügbar ist.

## Dateien nach Themen ordnen

Ihre Dateien kommen in den Ordnern an, die sie in Canvas hatten. Öffnen Sie das Ansichtsmenü über Ihren Dateien und wählen Sie **Schlagworte**, um sie nach Themen zu sehen. Themen erscheinen, sobald eine Lernkarte den Kurs sortiert hat. Ihre eigenen #Schlagworte stehen oben.

## Mit einer Notiz anfangen

Öffnen Sie eine importierte PDF-Datei in Notizen. Sobald die extrahierte Notiz bereit ist, öffnen Sie sie neben der PDF-Datei. Korrigieren Sie Fehler bei der Texterkennung und ergänzen Sie Ihre eigene Erklärung. Danach können Sie im Chat eine Frage zu dieser Notiz stellen.

Auch diese Anleitung ist eine normale Notiz. Sie können sie ändern oder löschen, wenn Sie sie nicht mehr brauchen.

## Wer ist Oghma?

In der irischen Mythologie ist Oghma mit Sprache und Lernen verbunden. Auch die Ogham-Schrift trägt seinen Namen.`;
  }

  const topic = TOPICS_BY_ID.get("getting-started")!;
  return `${renderTopic(topic)}

## Who is Oghma?

In Irish mythology, Oghma is linked with language and learning. The Ogham script also bears his name.`;
}
