"use client";

import SheetPanel from "@/components/navigation/sheet-panel";
import SheetHandle from "@/components/navigation/sheet-handle";

import { reportTelemetry } from "@/lib/marketing/client";

import {
  Fragment,
  type KeyboardEvent as ReactKeyboardEvent,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  useId,
} from "react";
import { Dialog, Transition } from "@headlessui/react";
import { usePathname, useRouter } from "next/navigation";
import {
  AcademicCapIcon,
  ChatBubbleLeftRightIcon,
  ClockIcon,
  Cog6ToothIcon,
  DocumentTextIcon,
  MagnifyingGlassIcon,
  SparklesIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import { NAV_GROUPS } from "@/components/navigation/nav-items";
import useMediaQuery from "@/lib/hooks/use-media-query";
import usePomodoroStore from "@/lib/notes/state/pomodoro";
import { postNativeOfflineOpen, supportsNativeOffline, useNativeAppBridge } from "@/lib/native-app";
import { DESTINATIONS, SIDE_PANEL_DESTINATIONS, destinationTitle, matchDestinations, type Destination } from "@/lib/global-search/destinations";
import useGlobalSearchStore from "@/lib/global-search/state";
import useI18n from "@/lib/notes/hooks/use-i18n";
import useLayoutStore, { type RightPanelTab } from "@/lib/notes/state/layout";
import { resolveNoteRoute } from "@/lib/notes/utils/note-route";
import { isRecord } from "@/lib/utils/is-record";

type ResultType = "destination" | "note" | "chat" | "quiz";
type ResultSource = "keyword" | "semantic" | "recent" | "destination";

interface SearchResult {
  id: string;
  type: ResultType;
  title: string;
  subtitle?: string;
  snippet?: string;
  href?: string;
  action?: Destination["action"];
  source: ResultSource;
  sideTool?: RightPanelTab;
}

interface ResultsBySection {
  destinations: SearchResult[];
  notes: SearchResult[];
  chats: SearchResult[];
  quizzes: SearchResult[];
}

const HOME_PAGES = ["coursework", "study-map", "notes", "chat"];

interface PageHint {
  id: string;
  match: boolean;
}

const SECTION_LABELS: Record<keyof ResultsBySection, string> = {
  destinations: "Destinations",
  notes: "Notes",
  chats: "AI Chats",
  quizzes: "Quizzes",
};

const KEYWORD_DEBOUNCE_MS = 120;
// a search by meaning spends the per-user search budget and a paid embedding,
// so wait for a real pause rather than the gap between keystrokes
const MEANING_DEBOUNCE_MS = 500;
const MEANING_MIN_LENGTH = 3;

const SECTION_ORDER: (keyof ResultsBySection)[] = [
  "destinations",
  "notes",
  "chats",
  "quizzes",
];

const NAV_ITEMS = NAV_GROUPS.flatMap((group) => group.items);

function resultIcon({ type, href, action }: SearchResult) {
  if (type === "note") return DocumentTextIcon;
  if (type === "chat") return ChatBubbleLeftRightIcon;
  if (type === "quiz") return AcademicCapIcon;
  if (action === "focus") return ClockIcon;
  return NAV_ITEMS.find((item) => href?.startsWith(item.href))?.icon ?? Cog6ToothIcon;
}

function pageResults(
  ids: string[],
  usable: (page: Destination) => boolean,
  translate: (key: string) => string,
): SearchResult[] {
  return ids.flatMap((id) => {
    const page = DESTINATIONS.find((destination) => destination.id === id);
    if (!page || !usable(page)) return [];
    const { subtitle, href, action } = page;
    return [{ id, type: "destination", title: destinationTitle(page, translate), subtitle, href, action, source: "destination" }];
  });
}

function pageHints(value: unknown): PageHint[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((hint: unknown) =>
    isRecord(hint) && typeof hint.id === "string" && typeof hint.match === "boolean"
      ? [{ id: hint.id, match: hint.match }]
      : [],
  );
}

function resultKey(result: SearchResult) {
  return `${result.type}-${result.id}`;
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
    (value.snippet === undefined || typeof value.snippet === "string")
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
  const pathname = usePathname();
  const setRightPanelTab = useLayoutStore((state) => state.setRightPanelTab);
  const setRightPanelOpen = useLayoutStore((state) => state.setRightPanelOpen);
  const { visible, close } = useGlobalSearchStore();
  const [query, setQuery] = useState("");
  const [remoteResults, setRemoteResults] = useState<
    Omit<ResultsBySection, "destinations">
  >({ notes: [], chats: [], quizzes: [] });
  const [loading, setLoading] = useState(false);
  const [searchError, setSearchError] = useState<"failed" | "session" | "meaning" | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const [resultsQuery, setResultsQuery] = useState<string | null>(null);
  const resultsId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [pages, setPages] = useState<PageHint[]>([]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef(0);
  const trimmedQuery = query.trim();
  const isPhone = useMediaQuery("(min-width: 1024px)") === false;
  const nativeApp = !!useNativeAppBridge();
  const usable = ({ only }: Destination) =>
    only === undefined ||
    (only === "phone" && isPhone) ||
    (only === "native" && nativeApp) ||
    (only === "offline" && nativeApp && supportsNativeOffline());

  const current = resultsQuery === trimmedQuery;
  const typedPages = trimmedQuery
    ? matchDestinations(trimmedQuery, t).filter(usable).slice(0, 5).map((page) => page.id)
    : HOME_PAGES;
  const meantPages = current ? pages.filter((page) => page.match).map((page) => page.id) : [];
  const sideMatches = trimmedQuery && resolveNoteRoute(pathname).type === "load"
    ? matchDestinations(trimmedQuery, t, SIDE_PANEL_DESTINATIONS).map((page) => page.id)
    : [];
  const sideResults = SIDE_PANEL_DESTINATIONS
    .filter((page) => sideMatches.includes(page.id))
    .sort((a, b) => sideMatches.indexOf(a.id) - sideMatches.indexOf(b.id))
    .map((page): SearchResult => ({
      id: `side-${page.id}`,
      type: "destination",
      title: t(page.title),
      subtitle: page.subtitle,
      source: "destination",
      sideTool: page.id,
    }));
  const pageMatches = pageResults([...new Set([...typedPages, ...meantPages])], usable, t);
  const best = matchDestinations(trimmedQuery, t, [...DESTINATIONS, ...SIDE_PANEL_DESTINATIONS]).filter(usable)[0];
  const sideFirst = SIDE_PANEL_DESTINATIONS.some((page) => page === best);
  const results: ResultsBySection = {
    destinations: sideFirst ? [...sideResults, ...pageMatches] : [...pageMatches, ...sideResults],
    ...(current ? remoteResults : { notes: [], chats: [], quizzes: [] }),
  };
  const onlyClosest = current && !loading && !searchError && flattenResults(results).length === 0;
  if (onlyClosest) results.destinations = pageResults(pages.map((page) => page.id), usable, t);

  const flatResults = flattenResults(results);
  const selectedIndex = Math.max(0, flatResults.findIndex((result) => resultKey(result) === selectedKey));
  const selectedResult = flatResults[selectedIndex] ?? null;
  const readSelectedKey = useEffectEvent(() => selectedResult && resultKey(selectedResult));
  const hasAnyResult = flatResults.length > 0;

  const handleClose = () => {
    abortRef.current?.abort();
    close();
    setQuery("");
    setRemoteResults({ notes: [], chats: [], quizzes: [] });
    setPages([]);
    setSelectedKey(null);
    setLoading(false);
    setSearchError(null);
    setResultsQuery(null);
  };

  const openResult = (result: SearchResult | null) => {
    if (!result) return;
    handleClose();
    if (result.sideTool) {
      setRightPanelTab(result.sideTool);
      setRightPanelOpen(true);
    } else if (result.action === "offline") {
      postNativeOfflineOpen();
    } else if (result.action === "focus") {
      const focus = usePomodoroStore.getState();
      if (focus.phase === "idle") focus.openPicker();
      else focus.openView();
    } else if (result.href) {
      // opening something on the page you're already on shouldn't add a step to Back
      if (result.href.startsWith(`${window.location.pathname}?open=`)) router.replace(result.href);
      else router.push(result.href);
    }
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

    // a failed second request leaves the keyword matches on screen
    let haveKeywords = false;
    const fail = (status?: number) => {
      if (requestSeqRef.current !== seq) return;
      setSearchError(status === 401 ? "session" : haveKeywords ? "meaning" : "failed");
      reportTelemetry({ kind: "error", name: "request_failed", route: "search" });
    };
    const load = async (mode: "keyword" | "meaning") => {
      const response = await fetch(
        `/api/global-search?q=${encodeURIComponent(trimmedQuery)}${mode === "keyword" ? "&mode=keyword" : ""}`,
        { signal: controller.signal },
      );
      if (!response.ok) {
        fail(response.status);
        return false;
      }
      const data: unknown = await response.json();
      if (requestSeqRef.current !== seq) return false;
      if (isRecord(data) && data.semanticNotesUnavailable === true) setSearchError("meaning");
      // rows can arrive above the highlighted one, so keep it highlighted
      if (mode === "meaning") setSelectedKey(readSelectedKey());
      setRemoteResults(normalizeApiResults(isRecord(data) ? data.results : undefined));
      setPages(pageHints(isRecord(data) ? data.destinations : undefined));
      setResultsQuery(trimmedQuery);
      return true;
    };
    const run = async () => {
      const startedAt = Date.now();
      haveKeywords = await load("keyword");
      if (!haveKeywords || trimmedQuery.length < MEANING_MIN_LENGTH) return;
      const pause = MEANING_DEBOUNCE_MS - KEYWORD_DEBOUNCE_MS - (Date.now() - startedAt);
      await new Promise((resolve) => window.setTimeout(resolve, Math.max(0, pause)));
      if (requestSeqRef.current === seq && !controller.signal.aborted) await load("meaning");
    };
    const timeout = window.setTimeout(() => {
      void run()
        .catch((error: unknown) => {
          if (!isRecord(error) || error.name !== "AbortError") fail();
        })
        .finally(() => {
          if (requestSeqRef.current === seq) setLoading(false);
        });
    }, trimmedQuery ? KEYWORD_DEBOUNCE_MS : 0);

    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [trimmedQuery, visible, retryCount]);

  useEffect(() => {
    if (visible) document.getElementById(`${resultsId}-${selectedIndex}`)?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex, selectedResult?.id, resultsId, visible]);

  const selectIndex = (index: number) => {
    const next = flatResults.at(index % flatResults.length);
    if (next) setSelectedKey(resultKey(next));
  };

  const onInputKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      selectIndex(selectedIndex + 1);
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      selectIndex(selectedIndex - 1);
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
              <SheetPanel open={visible} onClose={handleClose} className="w-full max-w-[800px] overflow-hidden rounded-radius-xl border border-border bg-surface-overlay shadow-float">
                <SheetHandle />
                <Dialog.Title className="sr-only">
                  {t("Search OghmaNotes")}
                </Dialog.Title>
                <div data-sheet-drag className="min-h-11 touch-none select-none flex items-center border-b border-border px-4 py-3">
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
                      setSelectedKey(null);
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
                        : searchError === "meaning"
                          ? t("Couldn’t search notes by meaning. Some matches may be missing.")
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
                            {onlyClosest ? t("No exact match. These pages are the closest.") : t(SECTION_LABELS[section])}
                          </div>
                          <ul role="presentation" className="px-2">
                            {sectionResults.map((result, index) => {
                              const globalIndex = runningIndex + index;
                              const selected = globalIndex === selectedIndex;
                              const Icon = resultIcon(result);

                              return (
                                <li key={`${result.type}-${result.id}`} role="presentation">
                                  <button
                                    type="button"
                                    id={`${resultsId}-${globalIndex}`}
                                    role="option"
                                    aria-selected={selected}
                                    tabIndex={-1}
                                    onMouseEnter={() =>
                                      setSelectedKey(resultKey(result))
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
                              openResult(pageResults(["chat"], usable, t)[0])
                            }
                            className="rounded-radius-md border border-border bg-surface px-3 py-1.5 text-xs font-medium text-text hover:bg-subtle"
                          >
                            {t("Open AI Chat")}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              openResult(pageResults(["notes"], usable, t)[0])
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
                              const Icon = resultIcon(selectedResult);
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
                            {selectedResult.href?.split("?")[0]}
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
              </SheetPanel>
            </Transition.Child>
          </div>
        </div>
      </Dialog>
    </Transition>
  );
}
