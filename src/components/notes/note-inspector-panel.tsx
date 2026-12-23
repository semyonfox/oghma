"use client";

import { useEffect, useState, useRef } from "react";
import {
  XMarkIcon,
  PlusIcon,
} from "@heroicons/react/24/outline";
import useLayoutStore, {
  type RightPanelTab,
} from "@/lib/notes/state/layout";
import useI18n from "@/lib/notes/hooks/use-i18n";
import { addTag as withTag, readTags, removeTag as withoutTag } from "@/lib/notes/frontmatter";
import dynamic from "next/dynamic";
import {
  readSidebarChatSession,
  rememberSidebarChatSession,
} from "@/lib/chat/sidebar-session";
import { buildChatSessionHref, buildNewChatHref } from "@/lib/chat/routes";
import { removeMarkdown } from "@/lib/notes/utils/markdown";
import useNoteStore from "@/lib/notes/state/note";
import { NoteConflictError } from "@/lib/notes/api/note";
import useSaveIndicatorStore, { saveIndicatorKey } from "@/lib/notes/state/save-indicator";
import { toast } from "sonner";
import NoteStudyLabels from "@/components/study-map/note-study-labels";

import ManualNoteCards from "./manual-note-cards";
import NoteSections from "./note-sections";

const ChatInterface = dynamic(
  () => import("@/components/chat/chat-interface"),
  { ssr: false }
);
const TodoTab = dynamic(
  () => import("@/components/notes/todo-tab"),
  { ssr: false }
);

interface InspectorNote {
  id: string;
  title?: string;
  content?: string;
  createdAt?: string;
  updatedAt?: string;
}

interface NoteReference {
  id: string;
  title?: string;
  excerpt?: string;
}

interface NoteReferences {
  incoming: NoteReference[];
  outgoing: NoteReference[];
}

function NoteSidebarChat({
  noteId,
  noteTitle,
}: {
  noteId: string;
  noteTitle?: string;
}) {
  const { t } = useI18n();
  const [sessionId, setSessionId] = useState<string>();

  useEffect(() => {
    setSessionId(readSidebarChatSession(noteId));
  }, [noteId]);

  const routeContext = { noteId, noteTitle };
  const fullChatHref = sessionId
    ? buildChatSessionHref(sessionId, routeContext)
    : buildNewChatHref(routeContext);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-shrink-0 items-center justify-between gap-2 px-4 pb-2 pt-3">
        <p className="truncate text-xs text-text-secondary" title={noteTitle || t("Untitled")}>
          {t("Asking about this note")}
        </p>
        <a
          href={fullChatHref}
          className="flex shrink-0 items-center gap-1 text-xs text-accent underline underline-offset-2 transition-colors hover:text-accent-hover"
          title={t("Open full chat")}
        >
          {t("Open AI chat")}
        </a>
      </div>
      <ChatInterface
        compact
        sessionId={sessionId}
        noteId={noteId}
        noteTitle={noteTitle}
        onSessionCreated={(newSessionId) => {
          rememberSidebarChatSession(noteId, newSessionId);
          setSessionId(newSessionId);
        }}
        className="min-h-0 flex-1"
      />
    </div>
  );
}

function formatTimestamp(value?: string) {
  if (!value) return null;

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;

  return {
    iso: date.toISOString(),
    label: new Intl.DateTimeFormat(undefined, {
      year: "numeric",
      month: "short",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      fractionalSecondDigits: 3,
      timeZoneName: "shortOffset",
    }).format(date),
  };
}

function ReferenceList({
  title,
  emptyLabel,
  references,
}: {
  title: string;
  emptyLabel: string;
  references: NoteReference[];
}) {
  return (
    <section>
      <h4 className="mb-2 text-xs font-medium text-text-tertiary">{title}</h4>
      {references.length ? (
        <ul className="space-y-1.5">
          {references.map((reference) => (
            <li key={reference.id}>
              <a
                href={`/notes/${reference.id}`}
                className="block rounded-radius-sm border border-border-subtle px-2.5 py-2 transition-colors hover:bg-subtle"
              >
                <span className="block truncate text-sm text-text-secondary">
                  {reference.title || "Untitled"}
                </span>
                {reference.excerpt && (
                  <span className="mt-0.5 block line-clamp-2 text-xs text-text-tertiary">
                    {removeMarkdown(reference.excerpt)}
                  </span>
                )}
              </a>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-text-tertiary">{emptyLabel}</p>
      )}
    </section>
  );
}

export default function NoteInspectorPanel({
  presentation = "desktop",
}: {
  presentation?: "desktop" | "drawer";
}) {
  const { t } = useI18n();
  const {
    activePane,
    paneA,
    paneB,
    rightPanelTab,
    setRightPanelTab,
  } = useLayoutStore();
  const activeFile = activePane === "B" && paneB ? paneB : paneA;
  const [note, setNote] = useState<InspectorNote | null>(null);
  const [references, setReferences] = useState<NoteReferences>({
    incoming: [],
    outgoing: [],
  });
  const [loading, setLoading] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  // tab state is driven by the layout store so icon-nav and file-view-pane can control it
  const activeTab = rightPanelTab;

  useEffect(() => {
    if (!activeFile?.fileId) {
      setNote(null);
      setReferences({ incoming: [], outgoing: [] });
      return;
    }

    let cancelled = false;
    const loads = { latest: 0, pending: false };
    const isStale = (load: number) => cancelled || load !== loads.latest;

    const loadReferences = async () => {
      const load = loads.latest;
      const response = await fetch(`/api/notes/${activeFile.fileId}/backlinks`).catch(() => null);
      if (!response?.ok || isStale(load)) return;
      const referencesData = await response.json();
      if (!isStale(load)) setReferences(referencesData);
    };

    const loadNote = async () => {
      loads.latest += 1;
      const load = loads.latest;
      loads.pending = true;
      setLoading(true);
      const run = async () => {
        const [response, referencesResponse] = await Promise.all([
          fetch(`/api/notes/${activeFile.fileId}`),
          fetch(`/api/notes/${activeFile.fileId}/backlinks`),
        ]);
        if (!response.ok) {
          if (!isStale(load)) setNote(null);
          return;
        }

        const data = await response.json();
        const referencesData = referencesResponse.ok
          ? await referencesResponse.json()
          : { incoming: [], outgoing: [] };
        if (!isStale(load)) {
          setNote(data);
          setReferences(referencesData);
        }
      };
      await run()
        .catch(() => {
          if (!isStale(load)) setNote(null);
        })
        .finally(() => {
          if (isStale(load)) return;
          loads.pending = false;
          setLoading(false);
        });
    };

    void loadNote();
    const handleNoteSave = (event: Event) => {
      const detail = (event as CustomEvent<{ fileId?: string; content?: unknown; updatedAt?: unknown }>).detail;
      if (detail?.fileId !== activeFile.fileId) return;
      const { content, updatedAt } = detail;
      // a load in flight may have read the note before this save
      if (typeof content !== "string" || loads.pending) {
        void loadNote();
        return;
      }
      // saves broadcast the stored body and stamp, so only backlinks need a refetch
      loads.latest += 1;
      setNote((prev) =>
        prev && prev.id === detail.fileId
          ? { ...prev, content, ...(typeof updatedAt === "string" ? { updatedAt } : {}) }
          : prev,
      );
      void loadReferences();
    };
    window.addEventListener("note-content-sync", handleNoteSave);

    return () => {
      cancelled = true;
      window.removeEventListener("note-content-sync", handleNoteSave);
    };
  }, [activeFile?.fileId, reloadKey]);

  const tags = readTags(note?.content);
  const createdTimestamp = formatTimestamp(note?.createdAt);
  const updatedTimestamp = formatTimestamp(note?.updatedAt);

  const [newTag, setNewTag] = useState("");
  const [isSavingTag, setIsSavingTag] = useState(false);
  const tagInputRef = useRef<HTMLInputElement>(null);
  const activeFileId = activeFile?.fileId ?? "";
  // tags rewrite the stored content, so an editor holding unsaved text for
  // this note would overwrite the tag (or lose its own edits) on its next save
  const editorHasUnsavedChanges = useSaveIndicatorStore((store) =>
    [store.files[activeFileId], store.files[saveIndicatorKey(activeFileId, "B")]].some(
      (indicator) => indicator && (indicator.ready === false || indicator.state !== "saved"),
    ),
  );
  // after switching files the previous note stays in state until the new
  // read lands; never write its content into the newly active note
  const tagNote = note && note.id === activeFileId ? note : null;
  const canEditTags = Boolean(tagNote) && !editorHasUnsavedChanges && !isSavingTag;

  // mutateNote broadcasts the saved body and stamp, which clean editors and this
  // panel adopt. the fence stops a stale panel overwriting edits made elsewhere
  const saveTaggedContent = async (fileId: string, content: string, expectedUpdatedAt?: string) => {
    await useNoteStore.getState().mutateNote(fileId, {
      content,
      ...(expectedUpdatedAt ? { expectedUpdatedAt } : {}),
    });
  };

  const tagSaveFailed = (error: unknown) => {
    if (error instanceof NoteConflictError) {
      toast.warning(t("Could not complete that action. Please try again."));
      setReloadKey((key) => key + 1);
      return;
    }
    toast.error(t("Failed to save note"));
  };

  const addTag = async () => {
    const tag = newTag.trim().replace(/^#/, "");
    if (!tag || !tagNote || !canEditTags) return;
    setIsSavingTag(true);
    const run = async () => {
      await saveTaggedContent(tagNote.id, withTag(tagNote.content ?? "", tag), tagNote.updatedAt);
      setNewTag("");
    };
    await run()
      .catch(tagSaveFailed)
      .finally(() => {
        setIsSavingTag(false);
      });
  };

  const removeTag = async (tagToRemove: string) => {
    if (!tagNote?.content || !canEditTags) return;
    const { id: noteId, content, updatedAt } = tagNote;
    setIsSavingTag(true);
    const run = async () => {
      await saveTaggedContent(noteId, withoutTag(content, tagToRemove), updatedAt);
    };
    await run()
      .catch(tagSaveFailed)
      .finally(() => {
        setIsSavingTag(false);
      });
  };

  const tabClasses = (tab: RightPanelTab) => `
    min-h-11 px-2.5 py-1.5 text-sm font-medium transition-colors border-b-2 -mb-px focus-visible:outline-2 focus-visible:outline-accent
    ${
      activeTab === tab
        ? "border-accent text-text"
        : "border-transparent text-text-tertiary hover:text-text"
    }
  `;

  return (
    <div className="h-full flex flex-col text-text">
      <div role="tablist" aria-label={t("Meta")} className="flex min-h-11 shrink-0 flex-wrap items-stretch gap-2 border-b border-border-subtle px-3"
        onKeyDown={(event) => {
          const tabs = ["meta", "ai", "tasks"] as const;
          const index = tabs.indexOf(activeTab);
          const next = event.key === "ArrowRight" ? (index + 1) % tabs.length
            : event.key === "ArrowLeft" ? (index + tabs.length - 1) % tabs.length
              : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : null;
          if (next === null) return;
          event.preventDefault();
          const tab = tabs[next];
          setRightPanelTab(tab);
          event.currentTarget.querySelector<HTMLButtonElement>(`#tab-${tab}`)?.focus();
        }}>
        {(["meta", "ai", "tasks"] as const).map((tab) => (
          <button key={tab} type="button" role="tab" id={`tab-${tab}`}
            aria-selected={activeTab === tab} aria-controls={`panel-${tab}`}
            tabIndex={activeTab === tab ? 0 : -1} onClick={() => setRightPanelTab(tab)}
            className={tabClasses(tab)}>
            {tab === "meta" ? t("Meta") : tab === "ai" ? t("AI") : t("Global Tasks")}
          </button>
        ))}
      </div>

      <div className="min-h-0 flex-1 flex flex-col overflow-hidden">
        {activeTab === "meta" && (
          <div
            id="panel-meta"
            role="tabpanel"
            aria-labelledby="tab-meta"
            className="flex-1 overflow-y-auto overscroll-contain p-4 space-y-5"
          >
            {loading ? (
              <p className="text-xs text-text-tertiary">{t("Loading...")}</p>
            ) : note ? (
              <>
                <dl className="space-y-3">
                  <div>
                    <dt className="text-xs text-text-tertiary">{t("Title")}</dt>
                    <dd className="mt-0.5 break-words text-text-secondary text-sm">
                      {note.title || activeFile?.title || t("Untitled")}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-text-tertiary">{t("Type")}</dt>
                    <dd className="mt-0.5 text-text-secondary text-sm">
                      {activeFile.fileType}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-text-tertiary">{t("Created")}</dt>
                    <dd className="mt-0.5 text-text-tertiary text-sm">
                      {createdTimestamp ? (
                        <time
                          dateTime={createdTimestamp.iso}
                          title={createdTimestamp.iso}
                        >
                          {createdTimestamp.label}
                        </time>
                      ) : (
                        t("Unknown")
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-text-tertiary">{t("Updated")}</dt>
                    <dd className="mt-0.5 text-text-tertiary text-sm">
                      {updatedTimestamp ? (
                        <time
                          dateTime={updatedTimestamp.iso}
                          title={updatedTimestamp.iso}
                        >
                          {updatedTimestamp.label}
                        </time>
                      ) : (
                        t("Unknown")
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-text-tertiary">{t("ID")}</dt>
                    <dd className="mt-0.5 break-all font-mono text-xs text-text-tertiary">
                      {note.id || activeFile.fileId}
                    </dd>
                  </div>
                </dl>

                {note.id === activeFile.fileId && <NoteSections key={`${note.id}:${note.updatedAt}`} noteId={note.id} revision={note.updatedAt} />}

                <ManualNoteCards key={activeFile.fileId} noteId={activeFile.fileId} />

                <div>
                  <p className="text-xs text-text-tertiary mb-2">{t("Tags")}</p>
                  <div className="flex flex-wrap gap-1.5 mb-2">
                    {tags.map((tag) => (
                      <span
                        key={tag}
                        className="group flex items-center gap-1 rounded-full border border-border-subtle bg-subtle pl-2 pr-1 py-0.5 text-xs text-text-tertiary"
                      >
                        #{tag}
                        <button
                          type="button"
                          onClick={() => void removeTag(tag)}
                          disabled={!canEditTags}
                          className={`flex shrink-0 items-center justify-center rounded-full transition-opacity hover:text-error-700 dark:hover:text-error-400 ${presentation === "drawer" ? "h-11 w-11" : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"}`}
                          title={t("Remove tag")}
                          aria-label={`${t("Remove tag")} #${tag}`}
                        >
                          <XMarkIcon className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                  <div className="flex items-center gap-1.5 bg-input border border-border rounded-radius-md px-2 py-1 focus-within:border-accent/50 transition-colors">
                    <span className="text-text-tertiary text-xs">#</span>
                    <input
                      ref={tagInputRef}
                      type="text"
                      value={newTag}
                      onChange={(e) => setNewTag(e.target.value.replace(/^#/, "").replace(/\s/g, "-"))}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void addTag();
                      }}
                      disabled={!canEditTags}
                      placeholder={t("add tag")}
                      aria-label={t("add tag")}
                      className={`flex-1 bg-transparent text-text placeholder:text-text-tertiary focus:outline-none disabled:opacity-50 min-w-0 ${presentation === "drawer" ? "text-base" : "text-xs"}`}
                    />
                    <button
                      type="button"
                      onClick={() => void addTag()}
                      aria-label={t("add tag")}
                      disabled={!newTag.trim() || !canEditTags}
                      className={`flex shrink-0 items-center justify-center text-text-tertiary hover:text-text-secondary disabled:opacity-30 transition-colors ${presentation === "drawer" ? "h-11 w-11" : ""}`}
                    >
                      <PlusIcon className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div>
                  <p className="text-xs text-text-tertiary mb-2">{t("Study map")}</p>
                  <NoteStudyLabels noteId={activeFile.fileId} compact />
                </div>

                <div className="space-y-4 border-t border-border-subtle pt-4">
                  <ReferenceList
                    title={t("Linked from")}
                    emptyLabel={t("No backlinks yet")}
                    references={references.incoming}
                  />
                  <ReferenceList
                    title={t("Links to")}
                    emptyLabel={t("No note references yet")}
                    references={references.outgoing}
                  />
                </div>
              </>
            ) : (
              <p className="text-xs text-text-tertiary">
                {t("Select a note to view metadata.")}
              </p>
            )}
          </div>
        )}

        {activeTab === "ai" && (
          <div
            id="panel-ai"
            role="tabpanel"
            aria-labelledby="tab-ai"
            className="flex-1 flex flex-col min-h-0"
          >
            {activeFile?.fileId ? (
              <NoteSidebarChat
                key={activeFile.fileId}
                noteId={activeFile.fileId}
                noteTitle={activeFile.title}
              />
            ) : (
              <div className="p-4 flex flex-col items-center gap-2 text-center">
                <p className="text-xs text-text-tertiary">
                  {t("Select a note to start chatting with AI.")}
                </p>
                <a
                  href="/chat"
                  className="text-xs text-text-tertiary hover:text-text-secondary transition-colors"
                >
                  {t("Open AI chat")}
                </a>
              </div>
            )}
          </div>
        )}

        {activeTab === "tasks" && (
          <div id="panel-tasks" role="tabpanel" aria-labelledby="tab-tasks" className="flex min-h-0 flex-1 flex-col">
            <TodoTab surface={presentation === "drawer" ? "full" : "compact"} />
          </div>
        )}
      </div>
    </div>
  );
}
