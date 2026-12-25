"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  ArrowLeftIcon,
} from "@heroicons/react/24/outline";
import useI18n from "@/lib/notes/hooks/use-i18n";
import { Locale, normalizeLocale } from "@/locales";
import { useSettingsStore } from "@/lib/notes/state/ui/settings";
import {
  cn,
  errorNoticeClass,
  secondaryBtnClass,
} from "@/components/settings/settings-utils";
import {
  SettingsCard,
  SettingsCardBody,
} from "@/components/settings/settings-card";
import {
  DEFAULT_EDITOR_SIZE,
  normalizeEditorSize,
} from "@/lib/notes/editor-width";

import dynamic from "next/dynamic";
import TelemetryPreference from "@/components/telemetry-preference";
import AccountSection from "@/components/settings/account-section";
import type { FormState } from "@/components/settings/account-section";
import CourseVisibilityManager, {
  mergeCourseVisibilityItems,
} from "@/components/course-visibility/course-visibility-manager";
import EditorThemeSection from "@/components/settings/editor-theme-section";
import PasswordSection from "@/components/settings/password-section";
import useCourseStore from "@/lib/notes/state/courses";
import { postNativeRemindersOpen, postNativeUpdates, postNativeOfflineAccount, supportsNativeReminders, useNativeAppBridge } from "@/lib/native-app";
import { useWorkspaceSession } from "@/components/providers/workspace-lifecycle-provider";
import { resetWorkspaceClientState } from "@/lib/notes/workspace-lifecycle";
import { publishWorkspaceInvalidation } from "@/lib/notes/workspace-invalidation";
import { applyColourTheme } from "@/lib/notes/theme";
import useNoteTreeStore from "@/lib/notes/state/tree";
import PrimaryNavigation from "@/components/navigation/primary-navigation";
import PageBar from "@/components/navigation/page-bar";
import OpenFromLink from "@/components/navigation/open-from-link";
import { SETTINGS_SECTIONS, settingRow } from "@/lib/settings/sections";
import MobileBottomNavigation from "@/components/navigation/mobile-bottom-navigation";

const CanvasSection = dynamic(
  () => import("@/components/settings/canvas-section"),
);
const AISection = dynamic(() => import("@/components/settings/ai-section"));
const DataExportSection = dynamic(
  () => import("@/components/settings/data-export-section"),
);
const DangerSection = dynamic(
  () => import("@/components/settings/danger-section"),
);

type QuizCourse = { courseId: string; courseName: string; isActive: boolean; dueCount: number; totalCards: number };
function mapQuizCourses(courses: QuizCourse[]) {
  return courses.map((course) => ({
    courseId: course.courseId,
    courseName: course.courseName,
    isActive: course.isActive,
    dueCount: course.dueCount,
    totalCards: course.totalCards,
    hasDueItems: course.dueCount > 0,
  }));
}

type SavedProfile = Pick<
  FormState,
  "firstName" | "lastName" | "email" | "timezone" | "locale"
>;
type SavedEditorSettings = Pick<FormState, "theme" | "editorWidth">;

function isCurrentWorkspace(ownerUserId: string | null, generation: number) {
  const tree = useNoteTreeStore.getState();
  return tree.ownerUserId === ownerUserId && tree.generation === generation;
}

export default function SettingsPage() {
  const router = useRouter();
  const { t, activeLocale } = useI18n();
  const { setSettings } = useSettingsStore();
  const nativeAppBridge = useNativeAppBridge();
  const { userId } = useWorkspaceSession();
  const {
    settings: courseSettings,
    fetchSettings,
    archiveCourse,
    unarchiveCourse,
  } = useCourseStore();
  const [formState, setFormState] = useState<FormState>({
    firstName: "",
    lastName: "",
    email: "",
    timezone: "UTC",
    theme: "system",
    editorWidth: DEFAULT_EDITOR_SIZE,
    locale: Locale.EN,
  });
  const [savedProfile, setSavedProfile] = useState<SavedProfile | null>(null);
  const [savedEditorSettings, setSavedEditorSettings] =
    useState<SavedEditorSettings | null>(null);
  const [savingSection, setSavingSection] = useState<string | null>(null);
  const [activeSection, setActiveSection] = useState("account");
  const [isSigningOut, setIsSigningOut] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);
  // the last cards never reach the top, so a chosen section stays marked until the reader scrolls
  const jumped = useRef(false);
  const sectionListRef = useRef<HTMLUListElement>(null);
  const [quizCourses, setQuizCourses] = useState<ReturnType<typeof mapQuizCourses>>([]);
  const [courseVisibilityLoading, setCourseVisibilityLoading] = useState(true);
  const [courseVisibilityError, setCourseVisibilityError] = useState(false);

  // Read the displayed language without making the settings fetch depend on
  // it; saving a language changes it and would otherwise refetch the form.
  const readActiveLocale = useEffectEvent(() => activeLocale);

  const navigation = SETTINGS_SECTIONS.map(({ id, label }) => ({ id, name: t(label) }));

  const loadCourseVisibility = async () => {
    setCourseVisibilityError(false);

    const [coursesResponse] = await Promise.all([
      fetch("/api/quiz/dashboard/courses?includeArchived=1"),
      fetchSettings(),
    ]);

    if (!coursesResponse.ok) {
      throw new Error("Failed to load course visibility settings");
    }

    const data = await coursesResponse.json();
    setQuizCourses(mapQuizCourses(data.courses || []));
  };

  const courseVisibilityItems = mergeCourseVisibilityItems(
    quizCourses.map((course) => ({
      ...course,
      contextText:
        course.totalCards > 0
          ? t("{dueCount} due · {totalCards} cards", {
              dueCount: course.dueCount,
              totalCards: course.totalCards,
            })
          : t("No quiz cards yet"),
    })),
    courseSettings,
  );

  useEffect(() => {
    const loadUserData = async () => {
      const run = async () => {
        let profile: SavedProfile = {
          firstName: "",
          lastName: "",
          email: "",
          timezone: "UTC",
          locale: readActiveLocale() ?? Locale.EN,
        };
        let editorSettings: SavedEditorSettings = {
          theme: "system",
          editorWidth: DEFAULT_EDITOR_SIZE,
        };

        const profileResponse = await fetch("/api/auth/me");
        if (profileResponse.ok) {
          const { user } = await profileResponse.json();
          if (user) {
            const nameParts = (
              typeof user.displayName === "string" ? user.displayName.trim() : ""
            ).split(/\s+/);
            profile = {
              ...profile,
              firstName: nameParts[0] || "",
              lastName: nameParts.slice(1).join(" ") || "",
              email: user.email || "",
              timezone: "UTC",
            };
          }
        }

        const settingsResponse = await fetch("/api/settings");
        if (settingsResponse.ok) {
          const settingsData = await settingsResponse.json();
          setSettings(settingsData);
          profile = {
            ...profile,
            timezone: settingsData.timezone || "UTC",
            locale:
              normalizeLocale(settingsData.locale) ??
              readActiveLocale() ??
              Locale.EN,
            ...(Object.hasOwn(settingsData, "firstName")
              ? { firstName: settingsData.firstName || "" }
              : {}),
            ...(Object.hasOwn(settingsData, "lastName")
              ? { lastName: settingsData.lastName || "" }
              : {}),
          };
          editorSettings = {
            theme: settingsData.theme || "system",
            editorWidth: normalizeEditorSize(settingsData.editorsize),
          };
        }

        setFormState((previous) => ({
          ...previous,
          ...profile,
          ...editorSettings,
        }));
        setSavedProfile(profile);
        setSavedEditorSettings(editorSettings);
      };
      await run()
        .catch((error: unknown) => {
          console.error("Failed to load user data:", error);
        });
    };
    void loadUserData();
  }, [setSettings]);

  const loadCourseVisibilityOnMount = useEffectEvent(loadCourseVisibility);
  useEffect(() => {
    const loadVisibility = async () => {
      setCourseVisibilityLoading(true);
      await loadCourseVisibilityOnMount()
        .catch((error: unknown) => {
          console.error("Failed to load course visibility:", error);
          setCourseVisibilityError(true);
        })
        .finally(() => {
          setCourseVisibilityLoading(false);
        });
    };

    void loadVisibility();
  }, []);

  useEffect(() => {
    const content = contentRef.current;
    if (!content) return;
    const handleScroll = () => {
      if (jumped.current) return;
      const line = content.getBoundingClientRect().top + 100;
      let visibleSection: string | null = null;
      for (const { id } of SETTINGS_SECTIONS) {
        const el = document.getElementById(id);
        if (el) {
          const rect = el.getBoundingClientRect();
          if (rect.top <= line && rect.bottom >= 0) {
            visibleSection = id;
          }
        }
      }
      if (visibleSection) setActiveSection(visibleSection);
    };
    const ownScroll = () => {
      jumped.current = false;
    };
    const inputs = ["wheel", "touchmove", "pointerdown", "keydown"];
    content.addEventListener("scroll", handleScroll);
    for (const input of inputs) content.addEventListener(input, ownScroll, { passive: true });
    return () => {
      content.removeEventListener("scroll", handleScroll);
      for (const input of inputs) content.removeEventListener(input, ownScroll);
    };
  }, []);

  // sections load on their own and push the target around, so hold it in view until someone uses the page
  const stopReveal = useRef<(() => void) | null>(null);
  const reveal = (id: string) => {
    const content = contentRef.current;
    if (!content) return;
    stopReveal.current?.();
    const section = SETTINGS_SECTIONS.find(
      (candidate) => candidate.id === id || candidate.rows.some((row) => row.id === id),
    );
    if (!section) return;
    jumped.current = true;
    setActiveSection(section.id);
    let focused: HTMLElement | null = null;
    const find = () => {
      if (section.id === id) {
        document.getElementById(id)?.scrollIntoView({ behavior: "auto" });
        return;
      }
      // the phone and desktop layouts each have their own sign out, and only one is showing
      const row = [...document.querySelectorAll<HTMLElement>(`[data-setting="${id}"]`)].find(
        (candidate) => candidate.offsetParent !== null,
      );
      if (!row) return;
      row.scrollIntoView({ behavior: "auto", block: "center", inline: "center" });
      if (row !== focused) row.focus({ preventScroll: true });
      focused = row;
    };
    const observer = new MutationObserver(find);
    const inputs = ["pointerdown", "wheel", "keydown"] as const;
    const stop = () => {
      observer.disconnect();
      for (const input of inputs) window.removeEventListener(input, stop);
    };
    stopReveal.current = stop;
    observer.observe(content, { childList: true, subtree: true });
    for (const input of inputs) window.addEventListener(input, stop, { passive: true });
    find();
  };
  const revealHash = useEffectEvent(() => {
    const id = window.location.hash.slice(1);
    if (SETTINGS_SECTIONS.some((section) => section.id === id)) reveal(id);
  });
  useEffect(() => {
    const onHashChange = () => revealHash();
    onHashChange();
    window.addEventListener("hashchange", onHashChange);
    return () => {
      window.removeEventListener("hashchange", onHashChange);
      stopReveal.current?.();
    };
  }, []);

  const restoreSavedTheme = useEffectEvent(() => {
    applyColourTheme(savedEditorSettings?.theme ?? "system");
  });
  useEffect(() => () => restoreSavedTheme(), []);

  useEffect(() => {
    applyColourTheme(formState.theme);
  }, [formState.theme]);

  useEffect(() => {
    const list = sectionListRef.current;
    const row = list?.querySelector<HTMLElement>("[aria-current]");
    if (list && row) list.scrollTop = row.offsetTop - list.clientHeight / 2;
  }, [activeSection]);

  const scrollToSection = (id: string) => {
    const el = document.getElementById(id);
    if (!el) return;
    jumped.current = true;
    setActiveSection(id);
    el.scrollIntoView({ behavior: "smooth" });
  };

  const handleSignOut = async (everywhere = false) => {
    const mutationOwner = userId;
    const mutationGeneration = useNoteTreeStore.getState().generation;
    let continuationOwner = mutationOwner;
    let continuationGeneration = mutationGeneration;
    setIsSigningOut(true);
    const run = async () => {
      const response = await fetch("/api/auth/logout", {
        method: "POST",
        ...(everywhere ? { headers: { "content-type": "application/json" }, body: JSON.stringify({ everywhere: true }) } : {}),
      });
      if (!response.ok) throw new Error(`logout failed: ${response.status}`);
      if (!isCurrentWorkspace(mutationOwner, mutationGeneration)) {
        if (mutationOwner) {
          publishWorkspaceInvalidation(mutationOwner, "session");
        }
        setIsSigningOut(false);
        return;
      }
      postNativeOfflineAccount(null);
      const clearing = resetWorkspaceClientState(null);
      const resetGeneration = useNoteTreeStore.getState().generation;
      continuationOwner = null;
      continuationGeneration = resetGeneration;
      if (mutationOwner) {
        publishWorkspaceInvalidation(mutationOwner, "session");
      }
      await clearing;
      if (!isCurrentWorkspace(null, resetGeneration)) {
        setIsSigningOut(false);
        return;
      }
      localStorage.removeItem("ogma-theme");
      document.cookie = "ogma-theme=; path=/; max-age=0";
      window.location.href = "/login";
    };
    await run()
      .catch(() => {
        if (isCurrentWorkspace(continuationOwner, continuationGeneration)) {
          toast.error(t("Failed to sign out"));
        }
        setIsSigningOut(false);
      });
  };

  const handleSetCourseVisibility = async (item: { courseId: string; courseName: string }, nextActive: boolean) => {
    if (nextActive) {
      await unarchiveCourse(item.courseId);
    } else {
      await archiveCourse(item.courseId, item.courseName);
    }

    await loadCourseVisibility();
  };

  const handleRestoreArchivedCourses = async (items: Array<{ courseId: string }>) => {
    await Promise.all(items.map((item: { courseId: string }) => unarchiveCourse(item.courseId)));
    await loadCourseVisibility();
  };

  const profileHasChanges =
    savedProfile !== null &&
    (formState.firstName !== savedProfile.firstName ||
      formState.lastName !== savedProfile.lastName ||
      formState.timezone !== savedProfile.timezone ||
      formState.locale !== savedProfile.locale);
  const editorHasChanges =
    savedEditorSettings !== null &&
    (formState.theme !== savedEditorSettings.theme ||
      normalizeEditorSize(formState.editorWidth) !==
        savedEditorSettings.editorWidth);
  const hasUnsavedSettings = profileHasChanges || editorHasChanges;

  useEffect(() => {
    if (!hasUnsavedSettings) return;

    const warnBeforeLeaving = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };

    window.addEventListener("beforeunload", warnBeforeLeaving);
    return () => window.removeEventListener("beforeunload", warnBeforeLeaving);
  }, [hasUnsavedSettings]);

  return (
    <div className="flex h-app overflow-hidden bg-app-page">
      <OpenFromLink page="settings" onOpen={reveal} />
      <div className="desktop-navigation-rail hidden w-64 shrink-0 border-r border-border lg:block">
        <PrimaryNavigation variant="sidebar">
          <nav
            aria-label={t("Settings")}
            className="flex min-h-0 flex-col border-t border-border-subtle pt-3"
          >
            <p aria-hidden="true" className="mb-1.5 px-2.5 text-xs font-medium text-text-tertiary">{t("Settings")}</p>
            <ul ref={sectionListRef} className="scroll-fade-y-auto relative min-h-0 overflow-y-auto">
              {navigation.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className={cn(
                      "min-h-8 w-full truncate rounded-radius-md px-2.5 text-start text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/50",
                      activeSection === item.id
                        ? "bg-subtle-hover font-medium text-text"
                        : "text-text-secondary hover:bg-subtle hover:text-text",
                    )}
                    aria-current={activeSection === item.id ? "location" : undefined}
                    onClick={() => scrollToSection(item.id)}
                  >
                    {item.name}
                  </button>
                </li>
              ))}
            </ul>
          </nav>
        </PrimaryNavigation>
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <PageBar title={t("Settings")} />
        <div className="shrink-0 border-b border-border-subtle lg:hidden">
          <div className="flex h-14 items-center gap-3 px-4">
            <button
              type="button"
              onClick={() => router.back()}
              className="ui-icon-button -ml-2"
              title={t("Back")}
              aria-label={t("Back")}
            >
              <ArrowLeftIcon className="h-5 w-5" />
            </button>
            <h1 className="text-xl font-semibold tracking-tight text-text">
              {t("Settings")}
            </h1>
          </div>
        </div>

        <nav className="settings-section-bar scroll-fade-x-auto shrink-0 border-b border-border-subtle overflow-x-auto overscroll-x-contain lg:hidden">
          <ul className="flex min-w-full items-center gap-x-2 px-4 py-2.5 text-sm font-medium sm:px-6">
            {navigation.map((item) => (
              <li key={item.id} className="whitespace-nowrap">
                <button
                  className={cn(
                    "min-h-11 rounded-full px-4 transition-colors",
                    activeSection === item.id
                      ? "atlas-raised text-text"
                      : "text-text-secondary ring-1 ring-inset ring-border hover:bg-subtle hover:text-text",
                  )}
                  aria-current={activeSection === item.id ? "location" : undefined}
                  onClick={() => scrollToSection(item.id)}
                >
                  {item.name}
                </button>
              </li>
            ))}
            <li className="whitespace-nowrap">
              <button
                {...settingRow("sign-out")}
                className="min-h-11 rounded-full px-4 text-error-700 hover:bg-error-500/10 dark:text-error-400 disabled:opacity-50"
                onClick={() => void handleSignOut()}
                disabled={isSigningOut}
              >
                {isSigningOut ? t("Signing out...") : t("Sign out")}
              </button>
              <button
                {...settingRow("sign-out-everywhere")}
                className="min-h-11 rounded-full px-4 text-error-700 dark:text-error-400 disabled:opacity-50"
                onClick={() => void handleSignOut(true)}
                disabled={isSigningOut}
              >{t("Sign out everywhere")}</button>
            </li>
          </ul>
        </nav>

        <div ref={contentRef} className="mobile-dock-clearance relative min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <div className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8">
            <main className="min-w-0 space-y-5 py-5 lg:py-8">
            <AccountSection
              formState={formState}
              setFormState={setFormState}
              savingSection={savingSection}
              setSavingSection={setSavingSection}
              hasChanges={profileHasChanges}
              onSaved={(savedProfileData) => {
                setSavedProfile({
                  ...savedProfileData,
                  email: formState.email,
                });
              }}
            />
            <div className="hidden justify-end gap-2 lg:flex">
              <button
                {...settingRow("sign-out-everywhere")}
                type="button"
                onClick={() => void handleSignOut(true)}
                disabled={isSigningOut}
                className={secondaryBtnClass}
              >
                {t("Sign out everywhere")}
              </button>
              <button
                {...settingRow("sign-out")}
                type="button"
                onClick={() => void handleSignOut()}
                disabled={isSigningOut}
                className={secondaryBtnClass}
              >
                {isSigningOut ? t("Signing out...") : t("Sign out")}
              </button>
            </div>
            {nativeAppBridge && (
              <div {...settingRow("updates")} className="flex flex-wrap justify-end gap-2">
                {supportsNativeReminders() && (
                  <button type="button" onClick={postNativeRemindersOpen} className={secondaryBtnClass}>
                    {t("Deadline reminders")}
                  </button>
                )}
                <button
                  type="button"
                  onClick={postNativeUpdates}
                  className={secondaryBtnClass}
                >
                  {t("Check for updates")}
                </button>
              </div>
            )}
            <EditorThemeSection
              formState={formState}
              setFormState={setFormState}
              savingSection={savingSection}
              setSavingSection={setSavingSection}
              hasChanges={editorHasChanges}
              onSaved={(savedEditorSettingsData) =>
                setSavedEditorSettings(savedEditorSettingsData)
              }
            />
            <PasswordSection
              savingSection={savingSection}
              setSavingSection={setSavingSection}
            />
            <CanvasSection />
            <AISection />
            <SettingsCard
              id="course-visibility"
              title={t("Course visibility")}
              description={t(
                "Hide archived courses from daily counts and restore them here when you need them again.",
              )}
            >
              <SettingsCardBody>
                {courseVisibilityLoading ? (
                  <div className="text-sm text-text-tertiary">
                    {t("Loading...")}
                  </div>
                ) : courseVisibilityError ? (
                  <div className={errorNoticeClass}>
                    {t("Could not load course visibility settings.")}
                  </div>
                ) : (
                  <CourseVisibilityManager
                    inline
                    items={courseVisibilityItems}
                    onToggleCourse={handleSetCourseVisibility}
                    onRestoreAll={handleRestoreArchivedCourses}
                  />
                )}
              </SettingsCardBody>
            </SettingsCard>
            <SettingsCard id="privacy" title={t("Privacy")}>
              <SettingsCardBody>
                <TelemetryPreference />
              </SettingsCardBody>
            </SettingsCard>
            <DataExportSection />
            <DangerSection />
            </main>
          </div>
        </div>
      </div>
      <MobileBottomNavigation />
    </div>
  );
}
