import { describe, expect, it, vi } from "vitest";
import {
  APP_GUIDE_TOPIC_IDS,
  APP_GUIDE_TOPICS,
  SUGGESTED_APP_HELP_PROMPTS,
  findAppGuideTopic,
  getAppGuide,
  renderGettingStartedNote,
} from "@/lib/chat/app-guide";
import { createChatTools } from "@/lib/chat/build-stream";
import { loadLocaleData } from "@/lib/i18n/locale-data";
import { Locale, supportedLocales } from "@/locales";

describe("app guide", () => {
  it("defines complete, unique topics with internal routes", () => {
    expect(new Set(APP_GUIDE_TOPICS.map((topic) => topic.id)).size).toBe(
      APP_GUIDE_TOPIC_IDS.length,
    );
    expect(APP_GUIDE_TOPICS.map((topic) => topic.id)).toEqual(
      APP_GUIDE_TOPIC_IDS,
    );

    for (const topic of APP_GUIDE_TOPICS) {
      expect(topic.title).not.toBe("");
      expect(topic.summary).not.toBe("");
      expect(topic.steps.length).toBeGreaterThan(0);
      expect(topic.routes.every((route) => route.startsWith("/"))).toBe(true);
    }
  });

  it.each([
    ["How do I import a Canvas course?", "canvas"],
    ["How do I submit an assignment to Canvas?", "coursework"],
    ["What grade do I need to reach 70%?", "coursework"],
    ["What does Use notes mean in chat?", "ai-chat"],
    ["My PDF is missing from search", "search-and-sources"],
    ["Help me schedule a Pomodoro", "calendar-and-focus"],
    ["I just registered, where do I start?", "getting-started"],
  ] as const)("matches %s to %s", (question, expected) => {
    expect(findAppGuideTopic(question)?.id).toBe(expected);
  });

  it("returns an overview instead of inventing a match", () => {
    expect(findAppGuideTopic("xyzzy plugh")).toBeNull();

    const result = getAppGuide();
    expect(result.matchedTopic).toBeNull();
    expect(result.guide).toContain("OghmaNotes app guide");
    expect(result.availableTopics).toHaveLength(APP_GUIDE_TOPIC_IDS.length);
  });

  it("renders the starter note from the canonical getting-started topic", () => {
    const note = renderGettingStartedNote();
    const guide = getAppGuide({ topic: "getting-started" }).guide;

    expect(note.startsWith(guide)).toBe(true);
    expect(note).toContain("/settings#canvas");
    expect(note).toContain("Who is Oghma?");
  });

  it("seeds the German starter note in German with the same Canvas route", () => {
    const note = renderGettingStartedNote(Locale.de_DE);

    expect(note).toContain("# Erste Schritte");
    expect(note).toContain("Einstellungen → Canvas");
    expect(note).toContain("/settings#canvas");
    expect(note).not.toContain("## Fun fact");
  });

  it("has non-empty translations for every suggested app-help prompt", async () => {
    for (const locale of supportedLocales) {
      const { dict } = await loadLocaleData(locale);
      for (const prompt of SUGGESTED_APP_HELP_PROMPTS) {
        expect(dict[prompt], `${locale}: ${prompt}`).toEqual(
          expect.stringMatching(/\S/),
        );
      }
    }
  });

  it.each([true, false])(
    "registers app-guide and retrieval tools when retrievalEnabled is %s",
    (retrievalEnabled) => {
      const { tools } = createChatTools(
        "user-id",
        "session-id",
        null,
        {},
        retrievalEnabled,
      );

      expect(tools).toHaveProperty("getAppGuide");
      expect("getChunks" in tools).toBe(retrievalEnabled);
      expect("readNote" in tools).toBe(retrievalEnabled);
    },
  );
});

it("shows content import steps only while the Canvas content switch is on", async () => {
  try {
    vi.stubEnv("CANVAS_CONTENT_IMPORT", "off");
    vi.resetModules();
    const disabled = await import("@/lib/chat/app-guide");
    expect(disabled.getAppGuide({ topic: "canvas" }).guide).toContain("Deadlines still sync");
    expect(disabled.getAppGuide({ topic: "canvas" }).guide).not.toContain("start the import");
    vi.stubEnv("CANVAS_CONTENT_IMPORT", "on");
    vi.resetModules();
    const enabled = await import("@/lib/chat/app-guide");
    expect(enabled.getAppGuide({ topic: "canvas" }).guide).toContain("start the import");
  } finally {
    vi.unstubAllEnvs();
    vi.resetModules();
  }
});
