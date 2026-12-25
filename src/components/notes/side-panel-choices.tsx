"use client";

import { useState, type ComponentType, type SVGProps } from "react";
import {
  ChatBubbleLeftRightIcon,
  ClipboardDocumentCheckIcon,
  DocumentIcon,
  InformationCircleIcon,
  MagnifyingGlassIcon,
  SparklesIcon,
} from "@heroicons/react/24/outline";
import NoteReferencePicker from "@/components/editor/note-reference-picker";
import { useSourceFile } from "@/components/editor/use-source-file";
import useI18n from "@/lib/notes/hooks/use-i18n";
import useLayoutStore from "@/lib/notes/state/layout";
import { resolveFileSpec } from "@/lib/notes/utils/open-linked-file";
import SidePanelPastChats from "./side-panel-past-chats";

export const SIDE_TOOLS = [
  { id: "meta", label: "Details", hint: "Tags, course and dates of the note you have open", icon: InformationCircleIcon },
  { id: "tasks", label: "Tasks", hint: "Everything you have to do", icon: ClipboardDocumentCheckIcon },
] as const;

function Choice({ icon: Icon, label, hint, onClick }: {
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  label: string;
  hint?: string;
  onClick: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        className="flex min-h-11 w-full items-center gap-3 rounded-radius-md px-3 py-1.5 text-left text-sm text-text transition-colors hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
        onClick={onClick}
      >
        <Icon className="h-5 w-5 shrink-0 text-text-tertiary" aria-hidden="true" />
        <span className="min-w-0">
          <span className="block font-medium">{label}</span>
          {hint && <span className="block truncate text-xs text-text-tertiary" title={hint}>{hint}</span>}
        </span>
      </button>
    </li>
  );
}

/** What can be opened in the side panel, for the plus button and for an empty panel. */
export default function SidePanelChoices({ toolsOnly, onChosen }: {
  toolsOnly: boolean;
  onChosen?: () => void;
}) {
  const { t } = useI18n();
  const mainFile = useLayoutStore((s) => s.paneA);
  const setRightPanelTab = useLayoutStore((s) => s.setRightPanelTab);
  const openChat = useLayoutStore((s) => s.openChat);
  const openNoteSource = useLayoutStore((s) => s.openNoteSource);
  const placeFileInPane = useLayoutStore((s) => s.placeFileInPane);
  const [searching, setSearching] = useState<"files" | "chats" | null>(null);
  const sourceFile = useSourceFile(mainFile.fileType === "note" ? mainFile.fileId : undefined);
  const choose = (open: () => void) => () => {
    open();
    onChosen?.();
  };

  if (searching === "files") {
    return (
      <NoteReferencePicker
        currentNoteId={mainFile.fileId}
        onClose={() => setSearching(null)}
        onPick={async (note, signal) => {
          const file = await resolveFileSpec(note.id);
          if (signal.aborted) return;
          if (!file) throw new Error("note unavailable");
          placeFileInPane(file, "B");
          onChosen?.();
        }}
      />
    );
  }
  if (searching === "chats") {
    return <SidePanelPastChats onOpened={() => onChosen?.()} onClose={() => setSearching(null)} />;
  }

  return (
    <ul>
      {!toolsOnly && (
        <Choice
          icon={MagnifyingGlassIcon}
          label={t("Slides, PDF or note")}
          hint={t("Search and open it beside this note")}
          onClick={() => setSearching("files")}
        />
      )}
      {!toolsOnly && sourceFile && (
        <Choice
          icon={DocumentIcon}
          label={sourceFile.fileType === "pdf" ? t("Original PDF") : t("Original file")}
          hint={sourceFile.title}
          onClick={choose(() => openNoteSource(sourceFile, true))}
        />
      )}
      <Choice
        icon={SparklesIcon}
        label={t("New AI chat")}
        hint={t("Ask about the note you have open")}
        onClick={choose(() => openChat())}
      />
      <Choice
        icon={ChatBubbleLeftRightIcon}
        label={t("Past chats")}
        hint={t("Carry on a chat in its own tab")}
        onClick={() => setSearching("chats")}
      />
      {SIDE_TOOLS.map(({ id, label, hint, icon }) => (
        <Choice
          key={id}
          icon={icon}
          label={t(label)}
          hint={t(hint)}
          onClick={choose(() => setRightPanelTab(id))}
        />
      ))}
    </ul>
  );
}
