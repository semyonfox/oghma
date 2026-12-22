"use client";

import { reportTelemetry } from "@/lib/marketing/client";

import {
  Fragment,
  type KeyboardEvent as ReactKeyboardEvent,
  useEffect,
  useRef,
  useState,
  useId,
} from "react";
import { Dialog, Transition } from "@headlessui/react";
import { useRouter } from "next/navigation";
import {
  AcademicCapIcon,
  ChatBubbleLeftRightIcon,
  Cog6ToothIcon,
  DocumentTextIcon,
  MagnifyingGlassIcon,
  SparklesIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import useGlobalSearchStore from "@/lib/global-search/state";
import useI18n from "@/lib/notes/hooks/use-i18n";
import { isRecord } from "@/lib/utils/is-record";

type ResultType = "destination" | "note" | "chat" | "quiz";
type ResultSource = "keyword" | "semantic" | "recent" | "destination";

interface SearchResult {
  id: string;
  type: ResultType;
  title: string;
  subtitle?: string;
  snippet?: string;
  href: string;
  source: ResultSource;
  keywords?: string[];
}

interface ResultsBySection {
  destinations: SearchResult[];
  notes: SearchResult[];
  chats: SearchResult[];
  quizzes: SearchResult[];
}

const DESTINATIONS: SearchResult[] = [
  { id: "coursework", type: "destination", title: "Coursework", subtitle: "Assignments, grades and feedback", href: "/coursework", source: "destination", keywords: ["assignments", "grades", "feedback", "marks", "submit", "canvas", "rubric"] },
  { id: "study-map", type: "destination", title: "Study map", subtitle: "Find topics, labels, and materials across modules", href: "/study-map", source: "destination", keywords: ["syllabus", "topics", "labels", "tags", "modules", "exams", "canvas"] },
  {
    id: "notes",
    type: "destination",
    title: "Notes",
    subtitle: "Open the notes workspace",
    href: "/notes",
    source: "destination",
    keywords: ["markdown", "documents", "files", "library"],
  },
  {
    id: "chat",
    type: "destination",
    title: "AI Chat",
    subtitle: "Open a new study chat",
    href: "/chat",
    source: "destination",
    keywords: ["assistant", "ask", "rag", "conversation"],
  },
  {
    id: "quiz",
    type: "destination",
    title: "Quiz",
    subtitle: "Review due cards",
    href: "/quiz",
    source: "destination",
    keywords: ["flashcards", "review", "study", "cards"],
  },
  {
    id: "calendar",
    type: "destination",
    title: "Calendar",
    subtitle: "Review assignments and schedule",
    href: "/calendar",
    source: "destination",
    keywords: ["assignments", "planner", "due", "schedule"],
  },
  {
    id: "settings",
    type: "destination",
    title: "Settings",
    subtitle: "Account, Canvas, AI, and data settings",
    href: "/settings",
    source: "destination",
    keywords: ["account", "preferences", "canvas", "export"],
  },
  {
    id: "settings-ai",
    type: "destination",
    title: "AI Settings",
    subtitle: "Model and Canvas access controls",
    href: "/settings#ai",
    source: "destination",
    keywords: ["model", "provider", "chat", "canvas access"],
  },
  {
    id: "settings-canvas",
    type: "destination",
    title: "Canvas",
    subtitle: "Connect and import Canvas courses",
    href: "/settings#canvas",
    source: "destination",
    keywords: ["lms", "import", "course", "token"],
  },
  {
    id: "settings-editor",
    type: "destination",
    title: "Editor & Theme",
    subtitle: "Theme and editor preferences",
    href: "/settings#editor",
    source: "destination",
    keywords: ["appearance", "dark", "light", "width"],
  },
  {
    id: "settings-account",
    type: "destination",
    title: "Account",
    subtitle: "Profile and account details",
    href: "/settings#account",
    source: "destination",
    keywords: ["profile", "email", "name"],
  },
];

const SECTION_LABELS: Record<keyof ResultsBySection, string> = {
  destinations: "Destinations",
  notes: "Notes",
  chats: "AI Chats",
  quizzes: "Quizzes",
};

// every request that fires spends the per-user search budget and a paid
// embedding, so wait for a real pause rather than the gap between keystrokes
const TYPING_DEBOUNCE_MS = 300;

const SECTION_ORDER: (keyof ResultsBySection)[] = [
  "destinations",
  "notes",
  "chats",
  "quizzes",
];

function resultIcon(type: ResultType) {
  if (type === "note") return DocumentTextIcon;
  if (type === "chat") return ChatBubbleLeftRightIcon;
  if (type === "quiz") return AcademicCapIcon;
  if (type === "destination") return Cog6ToothIcon;
  return MagnifyingGlassIcon;
}

function detailIcon(type: ResultType) {
  if (type === "note") return DocumentTextIcon;
  if (type === "chat") return SparklesIcon;
  if (type === "quiz") return AcademicCapIcon;
  if (type === "destination") return Cog6ToothIcon;
  return MagnifyingGlassIcon;
}

function matchesDestination(result: SearchResult, query: string) {
  if (!query) {
    return ["notes", "chat", "quiz", "study-map", "coursework", "settings"].includes(result.id);
  }

  const haystack = [
    result.title,
    result.subtitle,
    ...(result.keywords ?? []),
  ]
    .join(" ")
    .toLowerCase();
  return haystack.includes(query.toLowerCase());
}

function sourceLabel(source: ResultSource) {
  if (source === "semantic") return "Semantic";
  if (source === "recent") return "Recent";
  if (source === "destination") return "Open";
  return "Keyword";
}

function flattenResults(results: ResultsBySection) {
  return SECTION_ORDER.flatMap((section) => results[section]);
}

function isRemoteSearchResult(
  value: unknown,
  type: Exclude<ResultType, "destination">,
): value is SearchResult {
  if (!isRecord(value)) return false;
  return (
    value.type === type &&
    typeof value.id === "string" &&
    typeof value.title === "string" &&
    typeof value.href === "string" &&
    (value.source === "keyword" ||
      value.source === "semantic" ||
      value.source === "recent") &&
    (value.subtitle === undefined || typeof value.subtitle === "string") &&
    (value.snippet === undefined || typeof value.snippet === "string") &&
    (value.keywords === undefined ||
      (Array.isArray(value.keywords) &&
        value.keywords.every((keyword) => typeof keyword === "string")))
  );
}

function resultsOfType(
  value: unknown,
  type: Exclude<ResultType, "destination">,
): SearchResult[] {
  return Array.isArray(value)
    ? value.filter((result) => isRemoteSearchResult(result, type))
    : [];
}

export function normalizeApiResults(
  value: unknown,
): Omit<ResultsBySection, "destinations"> {
  if (!isRecord(value)) return { notes: [], chats: [], quizzes: [] };
  return {
    notes: resultsOfType(value.notes, "note"),
    chats: resultsOfType(value.chats, "chat"),
    quizzes: resultsOfType(value.quizzes, "quiz"),
  };
}

export default function GlobalSearchModal() {
  const { t } = useI18n();
  const router = useRouter();
  const { visible, close } = useGlobalSearchStore();
  const [query, setQuery] = useState("");
  const [remoteResults, setRemoteResults] = useState<
    Omit<ResultsBySection, "destinations">
  >({ notes: [], chats: [], quizzes: [] });
  const [loading, setLoading] = useState(false);
  const [searchError, setSearchError] = useState<"failed" | "session" | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const [resultsQuery, setResultsQuery] = useState<string | null>(null);
  const resultsId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const abortRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef(0);
  const trimmedQuery = query.trim();

  const results: ResultsBySection = {
    destinations: DESTINATIONS.filter((result) =>
      matchesDestination(result, trimmedQuery),
    ).slice(0, trimmedQuery ? 5 : 4),
    ...(resultsQuery === trimmedQuery ? remoteResults : { notes: [], chats: [], quizzes: [] }),
  };

  const flatResults = flattenResults(results);
  const selectedResult = flatResults[selectedIndex] ?? flatResults[0] ?? null;
  const hasAnyResult = flatResults.length > 0;

  const handleClose = () => {
    abortRef.current?.abort();
    close();
    setQuery("");
    setRemoteResults({ notes: [], chats: [], quizzes: [] });
    setSelectedIndex(0);
    setLoading(false);
    setSearchError(null);
    setResultsQuery(null);
  };

  const openResult = (result: SearchResult | null) => {
    if (!result) return;
    router.push(result.href);
    handleClose();
  };

  useEffect(() => {
    if (!visible) return;

    const seq = ++requestSeqRef.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setSearchError(null);
    setResultsQuery(null);

    const timeout = window.setTimeout(async () => {
      const run = async () => {
        const response = await fetch(
          `/api/global-search?q=${encodeURIComponent(trimmedQuery)}`,
          { signal: controller.signal },
        );
        if (!response.ok) {
          if (requestSeqRef.current === seq) {
            setRemoteResults({ notes: [], chats: [], quizzes: [] });
            setSearchError(response.status === 401 ? "session" : "failed");
            reportTelemetry({ kind: "error", name: "request_failed", route: "search" });
          }
          return;
        }

        const data: unknown = await response.json();
        if (requestSeqRef.current !== seq) return;
        setRemoteResults(
          normalizeApiResults(isRecord(data) ? data.results : undefined),
        );
        setResultsQuery(trimmedQuery);
      };
      await run()
        .catch((error: unknown) => {
          if (isRecord(error) && error.name === "AbortError") return;
          if (requestSeqRef.current === seq) {
            setRemoteResults({ notes: [], chats: [], quizzes: [] });
            setSearchError("failed");
            reportTelemetry({ kind: "error", name: "request_failed", route: "search" });
          }
        })
        .finally(() => {
          if (requestSeqRef.current === seq) {
            setLoading(false);
          }
        });
    }, trimmedQuery ? TYPING_DEBOUNCE_MS : 0);

    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [trimmedQuery, visible, retryCount]);

  useEffect(() => {
    if (visible) document.getElementById(`${resultsId}-${selectedIndex}`)?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex, selectedResult?.id, resultsId, visible]);

  useEffect(() => {
    if (selectedIndex > Math.max(flatResults.length - 1, 0)) {
      setSelectedIndex(0);
    }
  }, [flatResults.length, selectedIndex]);

  const onInputKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setSelectedIndex((index) =>
        flatResults.length === 0 ? 0 : (index + 1) % flatResults.length,
      );
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      setSelectedIndex((index) =>
        flatResults.length === 0
          ? 0
          : (index - 1 + flatResults.length) % flatResults.length,
      );
    }

    if (event.key === "Enter") {
      event.preventDefault();
      openResult(selectedResult);
    }
  };

  return (
    <Transition appear show={visible} as={Fragment}>
      <Dialog as="div" className="relative z-50" onClose={handleClose}>
        <Transition.Child
          as={Fragment}
          enter="ease-out duration-150"
          enterFrom="opacity-0"
          enterTo="opacity-100"
          leave="ease-in duration-100"
          leaveFrom="opacity-100"
          leaveTo="opacity-0"
        >
          <div className="fixed inset-0 bg-black/50 backdrop-blur-sm" />
        </Transition.Child>

        <div className="fixed inset-0 overflow-y-auto">
          <div className="flex min-h-full items-start justify-center p-3 pt-[12dvh] sm:p-6">
            <Transition.Child
              as={Fragment}
              enter="ease-out duration-150"
              enterFrom="opacity-0 scale-95"
              enterTo="opacity-100 scale-100"
              leave="ease-in duration-100"
              leaveFrom="opacity-100 scale-100"
              leaveTo="opacity-0 scale-95"
            >
              <Dialog.Panel className="w-full max-w-[800px] overflow-hidden rounded-radius-xl border border-border bg-surface-overlay shadow-float">
                <Dialog.Title className="sr-only">
                  {t("Search OghmaNotes")}
                </Dialog.Title>
                <div className="flex items-center border-b border-border px-4 py-3">
                  <MagnifyingGlassIcon
                    className={`h-5 w-5 shrink-0 ${loading ? "animate-pulse text-accent" : "text-text-tertiary"}`}
                  />
                  <input
                    ref={inputRef}
                    type="text"
                    className="ml-3 min-w-0 flex-1 border-none bg-transparent text-base sm:text-sm text-text outline-none placeholder:text-text-tertiary"
                    role="combobox"
                    aria-label={t("Search OghmaNotes")}
                    aria-autocomplete="list"
                    aria-expanded={visible}
                    aria-controls={resultsId}
                    aria-activedescendant={selectedResult ? `${resultsId}-${selectedIndex}` : undefined}
                    placeholder={t("Search OghmaNotes")}
                    value={query}
                    onChange={(event) => {
                      setQuery(event.target.value);
                      setSelectedIndex(0);
                    }}
                    onKeyDown={onInputKeyDown}
                    autoFocus
                  />
                  {hasAnyResult && !loading && (
                    <span aria-hidden="true" className="ml-3 hidden shrink-0 text-xs text-text-tertiary sm:inline">
                      {t("Search results: {count}", { count: flatResults.length })}
                    </span>
                  )}
                  <kbd
                    aria-hidden="true"
                    className="ml-3 hidden shrink-0 rounded-radius-sm border border-border bg-surface px-1.5 py-0.5 font-mono text-[11px] leading-4 text-text-tertiary sm:inline-block"
                  >
                    esc
                  </kbd>
                  <button
                    type="button"
                    onClick={handleClose}
                    className="ml-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-radius-md text-text-tertiary transition-colors hover:bg-subtle hover:text-text sm:h-8 sm:w-8"
                    title={t("Close")}
                    aria-label={t("Close")}
                  >
                    <XMarkIcon className="h-5 w-5" />
                  </button>
                </div>

                <div role="status" className="sr-only">
                  {loading
                    ? t("Searching...")
                    : searchError
                      ? null
                      : hasAnyResult
                        ? t("Search results: {count}", { count: flatResults.length })
                        : trimmedQuery
                          ? t('No matches for "{query}"', { query: trimmedQuery })
                          : t("No recent results")}
                </div>
                {searchError && (
                  <div className="flex flex-wrap items-center gap-3 border-b border-border-subtle px-4 py-3">
                    <p role="alert" className="text-sm text-error-700 dark:text-error-400">
                      {searchError === "session"
                        ? t("Your session has expired. Please log in again.")
                        : t("error.something_went_wrong")}
                    </p>
                    {searchError === "session" ? (
                      <a href="/login" className="text-sm font-semibold text-accent">
                        {t("Sign in")}
                      </a>
                    ) : (
                      <button type="button" onClick={() => {
                        inputRef.current?.focus();
                        setRetryCount((count) => count + 1);
                      }} className="min-h-11 rounded-radius-md px-3 text-sm font-semibold text-accent hover:bg-subtle">
                        {t("Try again")}
                      </button>
                    )}
                  </div>
                )}
                <div className="grid min-h-[320px] grid-cols-1 md:min-h-[430px] md:grid-cols-[minmax(0,1.1fr)_minmax(280px,0.9fr)]">
                  <div className="flex min-h-0 flex-col border-border md:border-r">
                  {trimmedQuery && (
                    <button
                      type="button"
                      onClick={() => {
                        handleClose();
                        router.push(`/chat?q=${encodeURIComponent(trimmedQuery)}`);
                      }}
                      className="mx-2 mt-2 flex items-center gap-3 rounded-radius-md bg-accent-soft px-3 py-2.5 text-left transition-colors hover:bg-accent-soft/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
                    >
                      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-radius-md bg-action text-on-action">
                        <SparklesIcon className="h-4 w-4" aria-hidden="true" />
                      </span>
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate text-sm font-medium text-text">
                          {t("Ask AI Chat about “{query}”", { query: trimmedQuery })}
                        </span>
                        <span className="text-xs text-text-secondary">{t("Searches your notes and cites them")}</span>
                      </span>
                    </button>
                  )}
                  <div id={resultsId} role="listbox" aria-label={t("Search OghmaNotes")} aria-busy={loading} className="max-h-[62dvh] overflow-y-auto">
                    {SECTION_ORDER.map((section) => {
                      const sectionResults = results[section];
                      if (sectionResults.length === 0) return null;

                      let runningIndex = 0;
                      for (const previous of SECTION_ORDER) {
                        if (previous === section) break;
                        runningIndex += results[previous].length;
                      }

                      return (
                        <div key={section} role="group" aria-label={t(SECTION_LABELS[section])} className="py-2">
                          <div className="px-4 pb-1 pt-2 text-xs font-semibold text-text-tertiary">
                            {t(SECTION_LABELS[section])}
                          </div>
                          <ul role="presentation" className="px-2">
                            {sectionResults.map((result, index) => {
                              const globalIndex = runningIndex + index;
                              const selected = globalIndex === selectedIndex;
                              const Icon = resultIcon(result.type);

                              return (
                                <li key={`${result.type}-${result.id}`} role="presentation">
                                  <button
                                    type="button"
                                    id={`${resultsId}-${globalIndex}`}
                                    role="option"
                                    aria-selected={selected}
                                    tabIndex={-1}
                                    onMouseEnter={() =>
                                      setSelectedIndex(globalIndex)
                                    }
                                    onClick={() => openResult(result)}
                                    className={`flex w-full items-start gap-3 rounded-radius-md px-2 py-2.5 text-left transition-colors ${
                                      selected
                                        ? "atlas-raised"
                                        : "hover:bg-subtle"
                                    }`}
                                  >
                                    <span
                                      className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-radius-md border ${
                                        selected
                                          ? "border-border bg-surface text-accent"
                                          : "border-border-subtle bg-surface-elevated text-text-tertiary"
                                      }`}
                                    >
                                      <Icon className="h-4 w-4" />
                                    </span>
                                    <span className="min-w-0 flex-1">
                                      <span className="flex min-w-0 items-center gap-2">
                                        <span className="truncate text-sm font-medium text-text">
                                          {result.title}
                                        </span>
                                        <span className="shrink-0 rounded-full border border-border px-1.5 py-0.5 text-[11px] text-text-tertiary">
                                          {sourceLabel(result.source)}
                                        </span>
                                      </span>
                                      {result.subtitle && (
                                        <span className="mt-0.5 block truncate text-xs text-text-tertiary">
                                          {result.subtitle}
                                        </span>
                                      )}
                                      {result.snippet && (
                                        <span className="mt-1 line-clamp-2 text-xs text-text-tertiary">
                                          {result.snippet}
                                        </span>
                                      )}
                                    </span>
                                  </button>
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      );
                    })}

                    {!hasAnyResult && loading && (
                      <div className="flex min-h-[320px] items-center justify-center">
                        <div className="h-6 w-6 rounded-full border-2 border-border border-t-accent animate-spin" />
                      </div>
                    )}

                    {!hasAnyResult && !loading && !searchError && (
                      <div className="flex min-h-[320px] flex-col items-center justify-center px-6 text-center">
                        <MagnifyingGlassIcon className="h-10 w-10 text-text-tertiary opacity-50" />
                        <p className="mt-3 text-sm font-medium text-text">
                          {trimmedQuery
                            ? t('No matches for "{query}"', {
                                query: trimmedQuery,
                              })
                            : t("No recent results")}
                        </p>
                        <div className="mt-4 flex flex-wrap justify-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              openResult(
                                DESTINATIONS.find(
                                  (item) => item.id === "chat",
                                ) ?? null,
                              )
                            }
                            className="rounded-radius-md border border-border bg-surface px-3 py-1.5 text-xs font-medium text-text hover:bg-subtle"
                          >
                            {t("Open AI Chat")}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              openResult(
                                DESTINATIONS.find(
                                  (item) => item.id === "notes",
                                ) ?? null,
                              )
                            }
                            className="rounded-radius-md border border-border bg-surface px-3 py-1.5 text-xs font-medium text-text hover:bg-subtle"
                          >
                            {t("Open Notes")}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                  </div>

                  <aside className="hidden max-h-[62dvh] overflow-y-auto bg-surface p-5 md:block">
                    {selectedResult ? (
                      <div className="flex h-full flex-col">
                        <div className="flex items-start gap-3">
                          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-radius-md border border-border-subtle bg-surface text-text-tertiary">
                            {(() => {
                              const Icon = detailIcon(selectedResult.type);
                              return <Icon className="h-5 w-5" />;
                            })()}
                          </span>
                          <div className="min-w-0">
                            <div className="font-mono text-[11px] uppercase tracking-wide text-text-tertiary">
                              {sourceLabel(selectedResult.source)}
                            </div>
                            <h2 className="mt-1 line-clamp-2 font-serif text-xl font-semibold tracking-tight text-text">
                              {selectedResult.title}
                            </h2>
                            {selectedResult.subtitle && (
                              <p className="mt-1 text-sm text-text-tertiary">
                                {selectedResult.subtitle}
                              </p>
                            )}
                          </div>
                        </div>

                        {selectedResult.snippet ? (
                          <div className="mt-5 font-serif text-[15px] leading-7 text-text-secondary">
                            {selectedResult.snippet}
                          </div>
                        ) : (
                          <div className="mt-5 break-all font-mono text-xs text-text-tertiary">
                            {selectedResult.href}
                          </div>
                        )}

                        <div className="mt-auto pt-6">
                          <button
                            type="button"
                            onClick={() => openResult(selectedResult)}
                            className="inline-flex w-full items-center justify-center rounded-radius-md bg-action px-3 py-2 text-sm font-semibold text-on-action transition-colors hover:bg-action-hover"
                          >
                            {t("Open")}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex h-full items-center justify-center text-sm text-text-tertiary">
                        {loading ? t("Searching...") : t("No preview")}
                      </div>
                    )}
                  </aside>
                </div>
                <div
                  aria-hidden="true"
                  className="hidden items-center gap-4 border-t border-border-subtle px-4 py-2 font-mono text-[11px] text-text-tertiary sm:flex"
                >
                  <span>↑↓ {t("navigate")}</span>
                  <span>↵ {t("open")}</span>
                  <span className="ml-auto">esc {t("close")}</span>
                </div>
              </Dialog.Panel>
            </Transition.Child>
          </div>
        </div>
      </Dialog>
    </Transition>
  );
}
