// @vitest-environment jsdom

import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  settings: {
    ai_canvas_access: false,
    ai_model: "deepseek/deepseek-v4-flash",
  },
  updateSettings: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/notes/hooks/use-i18n", () => ({
  __esModule: true,
  default: () => ({
    t: (key: string) => key,
  }),
}));

vi.mock("@/lib/notes/state/ui/settings", () => ({
  useSettingsStore: (selector?: (state: unknown) => unknown) => {
    const state = {
      settings: mocks.settings,
      updateSettings: mocks.updateSettings,
    };
    return selector ? selector(state) : state;
  },
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

import AISection from "@/components/settings/ai-section";
import { PLATFORM_AI } from "@/lib/personal-ai";

describe("AISection", () => {
  afterEach(() => vi.unstubAllGlobals());

  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      active: PLATFORM_AI,
      keys: { openrouter: null, anthropic: null, openai: null },
    })));
    mocks.settings = {
      ai_canvas_access: false,
      ai_model: "deepseek/deepseek-v4-flash",
    };
    vi.clearAllMocks();
  });

  it("reports a failed key and only leaves it when asked", async () => {
    const keys = { openrouter: null, anthropic: { lastVerifiedAt: null, failure: 402 }, openai: null };
    const request = vi.fn(async (_url: string, init?: RequestInit) =>
      Response.json({ active: init?.method === "PATCH" ? PLATFORM_AI : "anthropic", keys }));
    vi.stubGlobal("fetch", request);
    render(React.createElement(AISection));

    const leave = await screen.findByRole("button", { name: "Use OghmaNotes AI" });
    expect((screen.getByRole("radio", { name: /Anthropic/ }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole("radio", { name: /OpenAI/ }) as HTMLInputElement).disabled).toBe(true);
    expect(request).toHaveBeenCalledOnce();

    fireEvent.click(leave);
    await waitFor(() =>
      expect((screen.getByRole("radio", { name: /^OghmaNotes AI/ }) as HTMLInputElement).checked).toBe(true));
  });

  it("enables saving only after the Canvas access preference changes", async () => {
    render(React.createElement(AISection));
    await screen.findByRole("radio", { name: /^OghmaNotes AI/ });

    const saveButton = screen.getByRole("button", {
      name: "Save changes",
    }) as HTMLButtonElement;
    expect(saveButton.disabled).toBe(true);

    fireEvent.click(screen.getByRole("checkbox"));

    expect(saveButton.disabled).toBe(false);
    expect(screen.getByRole("status").textContent).toBe("Unsaved");
  });
});
