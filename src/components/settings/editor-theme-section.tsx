"use client";

import { settingRow } from "@/lib/settings/sections";
import {
  type Dispatch,
  type FormEvent,
  type ReactNode,
  type SetStateAction,
} from "react";
import { toast } from "sonner";
import useI18n from "@/lib/notes/hooks/use-i18n";
import { useSettingsStore } from "@/lib/notes/state/ui/settings";
import type { FormState } from "./account-section";
import { cn, saveSection } from "./settings-utils";
import { SaveFooter, SettingsCard, SettingsCardBody } from "./settings-card";
import {
  EDITOR_WIDTH_OPTIONS,
  normalizeEditorSize,
} from "@/lib/notes/editor-width";

type EditorSettings = Pick<FormState, "theme" | "editorWidth">;

type Props = {
  formState: FormState;
  setFormState: Dispatch<SetStateAction<FormState>>;
  savingSection: string | null;
  setSavingSection: Dispatch<SetStateAction<string | null>>;
  hasChanges: boolean;
  onSaved?: (savedSettings: EditorSettings) => void;
};

function TileGroup({ id, title, description, className, children }: {
  id: "theme" | "editor-width";
  title: string;
  description: string;
  className: string;
  children: ReactNode;
}) {
  const labelId = `settings-${id}-label`;
  return (
    <div {...settingRow(id)}>
      <p id={labelId} className="block text-sm/6 font-medium text-text">{title}</p>
      <p className="mb-3 text-xs text-text-tertiary">{description}</p>
      <div role="group" aria-labelledby={labelId} className={cn("grid gap-2", className)}>{children}</div>
    </div>
  );
}

// Selection is a ring, not a border, so choosing a tile never shifts layout.
function Tile({ active, onClick, className, children }: {
  active: boolean;
  onClick: () => void;
  className?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "flex min-h-11 flex-col items-center justify-center gap-1.5 rounded-radius-lg bg-surface p-2 text-sm transition-shadow focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
        active
          ? "font-semibold text-text ring-2 ring-accent"
          : "font-medium text-text-secondary ring-1 ring-border hover:ring-border-strong",
        className,
      )}
    >
      {children}
    </button>
  );
}

export default function EditorThemeSection({
  formState,
  setFormState,
  savingSection,
  setSavingSection,
  hasChanges,
  onSaved,
}: Props) {
  const { t } = useI18n();
  const { updateSettings } = useSettingsStore();
  const editorWidth = normalizeEditorSize(formState.editorWidth);

  const handleSave = (event: FormEvent<HTMLFormElement>) =>
    saveSection(event, "editor", setSavingSection, async () => {
      const saved = await updateSettings({ theme: formState.theme, editorsize: editorWidth });
      onSaved?.({
        theme: saved.theme ?? formState.theme,
        editorWidth: normalizeEditorSize(saved.editorsize ?? editorWidth),
      });
      toast.success(t("Editor settings saved"));
    }, t("Failed to save settings"));

  const themeOptions: Array<{
    label: string;
    value: FormState["theme"];
    preview: ReactNode;
  }> = [
    {
      label: t("System"),
      value: "system",
      preview: (
        <span className="flex h-9 w-full overflow-hidden rounded-radius-sm ring-1 ring-border">
          <span className="w-1/2 bg-neutral-100" />
          <span className="w-1/2 bg-neutral-900" />
        </span>
      ),
    },
    {
      label: t("Light"),
      value: "light",
      preview: (
        <span className="block h-9 w-full rounded-radius-sm bg-neutral-100 ring-1 ring-border" />
      ),
    },
    {
      label: t("Dark"),
      value: "dark",
      preview: (
        <span className="block h-9 w-full rounded-radius-sm bg-neutral-900 ring-1 ring-border" />
      ),
    },
  ];

  return (
    <SettingsCard
      id="editor"
      title={t("Editor & Theme")}
      description={t("Customize your note editor appearance and behavior.")}
      unsaved={hasChanges}
    >
      <form onSubmit={handleSave}>
        <SettingsCardBody>
          <div className="grid grid-cols-1 gap-x-6 gap-y-6 md:grid-cols-2">
            <TileGroup
              id="theme"
              title={t("Theme")}
              description={t("Choose how OghmaNotes looks. System follows your device setting.")}
              className="grid-cols-3"
            >
              {/* the page previews a theme straight away, Save keeps it */}
              {themeOptions.map((opt) => (
                <Tile
                  key={opt.value}
                  active={formState.theme === opt.value}
                  onClick={() => setFormState((prev) => ({ ...prev, theme: opt.value }))}
                >
                  {opt.preview}
                  {opt.label}
                </Tile>
              ))}
            </TileGroup>
            <TileGroup
              id="editor-width"
              title={t("Editor Width")}
              description={t("Controls the max width of the note editor. Can also be overridden per note.")}
              className="grid-cols-2"
            >
              {EDITOR_WIDTH_OPTIONS.map((size) => (
                <Tile
                  key={size.value}
                  active={editorWidth === size.value}
                  onClick={() => setFormState((prev) => ({ ...prev, editorWidth: size.value }))}
                  className="min-h-14 gap-0.5"
                >
                  <span>{t(size.label)}</span>
                  <span className="font-mono text-[11px] font-normal text-text-tertiary">{t(size.detail)}</span>
                </Tile>
              ))}
            </TileGroup>
          </div>
        </SettingsCardBody>
        <SaveFooter saving={savingSection === "editor"} disabled={savingSection !== null || !hasChanges} />
      </form>
    </SettingsCard>
  );
}
