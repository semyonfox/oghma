// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { renderToReadableStream } from "react-dom/server.browser";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let pathname = "/about";
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));

afterEach(() => vi.unstubAllGlobals());

import I18nRootProvider, {
  localeFromSettingsResponse,
  shouldRevalidateSettings,
} from "@/components/providers/i18n-root-provider";
import useI18n from "@/lib/notes/hooks/use-i18n";
import { Locale } from "@/locales";

function TranslationProbe() {
  const { activeLocale, locale, t } = useI18n();
  return (
    <>
      <output>{`${activeLocale}:${t("Language")}`}</output>
      <button
        type="button"
        onClick={() => locale(Locale.GA, { Language: "Teanga" })}
      >
        Switch
      </button>
    </>
  );
}

describe("I18nRootProvider", () => {
  it("loads the dictionary for the server-resolved locale", async () => {
    await act(async () => {
      render(
        <I18nRootProvider initialLocale={Locale.FR_FR}>
          <TranslationProbe />
        </I18nRootProvider>,
      );
    });

    expect(await screen.findByText("fr-FR:Langue")).toBeTruthy();
  });

  it("keeps the document language aligned with an immediate selector change", async () => {
    render(
      <I18nRootProvider>
        <TranslationProbe />
      </I18nRootProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Switch" }));

    await waitFor(() => {
      expect(screen.getByText("ga:Teanga")).toBeTruthy();
      expect(document.documentElement.lang).toBe(Locale.GA);
    });
  });
});

describe("I18nRootProvider server HTML", () => {
  it.each([Locale.EN, Locale.FR_FR])(
    "sends a large page once, already in %s",
    async (locale) => {
      const stream = await renderToReadableStream(
        <html lang={locale}>
          <body>
            <I18nRootProvider initialLocale={locale}>
              <h1>Large page</h1>
              <TranslationProbe />
              <p>{"x".repeat(50_000)}</p>
            </I18nRootProvider>
          </body>
        </html>,
      );
      await stream.allReady;
      const html = await new Response(stream).text();

      expect(html.match(/<h1/g)).toHaveLength(1);
      expect(html).not.toContain("<div hidden");
      expect(html).toContain(
        locale === Locale.EN ? "en:Language" : "fr-FR:Langue",
      );
    },
  );
});

describe("I18nRootProvider server reconciliation", () => {
  beforeEach(() => {
    document.cookie = "ogma-locale=; path=/; max-age=0";
    localStorage.clear();
  });

  it("keeps a selected language when a stale server render is replayed", async () => {
    const { rerender } = render(
      <I18nRootProvider initialLocale={Locale.EN}>
        <TranslationProbe />
      </I18nRootProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Switch" }));
    await waitFor(() => expect(screen.getByText("ga:Teanga")).toBeTruthy());

    // a prefetched route can still carry a locale from before the selection
    await act(async () => {
      rerender(
        <I18nRootProvider initialLocale={Locale.FR_FR}>
          <TranslationProbe />
        </I18nRootProvider>,
      );
    });

    expect(await screen.findByText("ga:Teanga")).toBeTruthy();
  });

  it("adopts a new server locale while the visitor has made no choice", async () => {
    const { rerender } = render(
      <I18nRootProvider initialLocale={Locale.EN}>
        <TranslationProbe />
      </I18nRootProvider>,
    );

    await act(async () => {
      rerender(
        <I18nRootProvider initialLocale={Locale.FR_FR}>
          <TranslationProbe />
        </I18nRootProvider>,
      );
    });

    await waitFor(() => expect(screen.getByText("fr-FR:Langue")).toBeTruthy());
  });
});

function LocaleProbe() {
  const { activeLocale } = useI18n();
  return <output>{activeLocale}</output>;
}

async function renderWithServerLocale(locale: Locale) {
  await act(async () => {
    render(
      <I18nRootProvider initialLocale={locale}>
        <LocaleProbe />
      </I18nRootProvider>,
    );
  });
}

function settingsPosts() {
  return vi
    .mocked(fetch)
    .mock.calls.filter(([, init]) => init?.method === "POST");
}

describe("I18nRootProvider account reconciliation", () => {
  beforeEach(() => {
    pathname = "/settings";
    document.cookie = "ogma-locale=; path=/; max-age=0";
    localStorage.clear();
  });

  afterEach(() => {
    pathname = "/about";
  });

  it("adopts a language picked before signing in when the account has none", async () => {
    document.cookie = "ogma-locale=ga; path=/";
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ theme: "system" }),
      }),
    );

    await renderWithServerLocale(Locale.EN);

    await waitFor(() =>
      expect(settingsPosts()).toEqual([
        [
          "/api/settings",
          expect.objectContaining({
            body: JSON.stringify({ locale: Locale.GA }),
          }),
        ],
      ]),
    );
    await waitFor(() => expect(screen.getByText(Locale.GA)).toBeTruthy());
  });

  it("reports a failed account adoption instead of treating it as saved", async () => {
    document.cookie = "ogma-locale=ga; path=/";
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ theme: "system" }),
        })
        .mockResolvedValueOnce({ ok: false, status: 503 }),
    );

    try {
      await renderWithServerLocale(Locale.EN);

      // the warning is the only place a failed adoption is observable
      await waitFor(() =>
        expect(warn).toHaveBeenCalledWith(
          "Failed to adopt the browser language preference:",
          expect.objectContaining({ message: "settings API returned 503" }),
        ),
      );
      await waitFor(() => expect(screen.getByText(Locale.GA)).toBeTruthy());
    } finally {
      warn.mockRestore();
    }
  });

  it("applies a stored account language over the browser preference", async () => {
    document.cookie = "ogma-locale=ga; path=/";
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ locale: Locale.FR_FR }),
      }),
    );

    await renderWithServerLocale(Locale.EN);

    await waitFor(() => expect(screen.getByText(Locale.FR_FR)).toBeTruthy());
    expect(settingsPosts()).toEqual([]);
  });

  it("leaves the account alone when the visitor never picked a language", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ theme: "system" }),
      }),
    );

    await renderWithServerLocale(Locale.FR_FR);

    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(settingsPosts()).toEqual([]);
    expect(screen.getByText(Locale.FR_FR)).toBeTruthy();
  });
});

describe("shouldRevalidateSettings", () => {
  it.each([
    "/notes",
    "/notes/note-1",
    "/chat/session-1",
    "/calendar",
    "/quiz",
    "/settings",
  ])("revalidates settings on private app path %s", (pathname) => {
    expect(shouldRevalidateSettings(pathname)).toBe(true);
  });

  it.each([
    "/",
    "/about",
    "/blog",
    "/blog/privacy-first-analytics",
    "/login",
    "/pricing",
    "/notes-public",
  ])("does not fetch authenticated settings on public path %s", (pathname) => {
    expect(shouldRevalidateSettings(pathname)).toBe(false);
  });
});

describe("localeFromSettingsResponse", () => {
  it("separates a stored language from an account that never chose one", () => {
    expect(localeFromSettingsResponse({ locale: "fr_FR" })).toBe(Locale.FR_FR);
    expect(localeFromSettingsResponse({ theme: "dark" })).toBeNull();
    expect(localeFromSettingsResponse({ locale: "removed-locale" })).toBeNull();
    expect(localeFromSettingsResponse(null)).toBeNull();
  });
});
