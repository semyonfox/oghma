import { Geist, Geist_Mono, Literata } from "next/font/google";
import I18nRootProvider from "@/components/providers/i18n-root-provider";
import ThemeProvider from "@/components/providers/theme-provider";
import NativeAppBridge from "@/components/providers/native-app-bridge";
import WorkspaceLifecycleProvider from "@/components/providers/workspace-lifecycle-provider";
import CanvasImportNotifications from "@/components/canvas/canvas-import-notifications";
import PomodoroTimerController from "@/components/pomodoro/pomodoro-timer-controller";
import ServerEventsController from "@/components/providers/server-events-controller";
import { hasSessionCookie } from "@/lib/auth/session-cookie";
import MarketingTracker from "@/components/marketing-tracker";
import GlobalSearchRoot from "@/components/search/global-search-root";
import { getRequestLocale } from "@/lib/i18n/server";
import { isRtlLocale } from "@/locales";
import { Toaster } from "sonner";
import { cookies } from "next/headers";
import type { ReactNode } from "react";
import type { Viewport } from "next";
import "./globals.css";

// Atlas type: Geist for the interface, Geist Mono for codes and metadata,
// Literata for reading and editorial headings.
const geist = Geist({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-geist",
});

const geistMono = Geist_Mono({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-geist-mono",
  // most pages have no code or metadata on first paint, so it loads where it is used
  preload: false,
});

const literata = Literata({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-literata",
});

// note text is set in Literata, so emphasis needs the real italic, not a synthetic slant.
// it joins the same font family, and apart from it so only text that slants loads it
const literataItalic = Literata({
  subsets: ["latin"],
  style: ["italic"],
  display: "swap",
  variable: "--font-literata-italic",
  preload: false,
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  interactiveWidget: "resizes-content",
};

export const metadata = {
  applicationName: "OghmaNotes",
  title: {
    default: "OghmaNotes",
    template: "%s | OghmaNotes",
  },
  description:
    "A study workspace that keeps your notes, files, deadlines, cited answers, flashcards and planning together.",
  metadataBase: new URL("https://oghmanotes.ie"),
  alternates: {
    canonical: "/",
  },
  keywords: [
    "OghmaNotes",
    "AI study platform",
    "RAG chat",
    "student notes",
    "semantic search",
    "adaptive quizzes",
    "spaced repetition",
    "PDF study assistant",
  ],
  authors: [{ name: "OghmaNotes Team", url: "https://oghmanotes.ie/about" }],
  creator: "OghmaNotes",
  publisher: "OghmaNotes",
  category: "education",
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-video-preview": -1,
      "max-image-preview": "large",
      "max-snippet": -1,
    },
  },
  other: {
    "compact-info": "https://oghmanotes.ie/info.md",
    "llms-txt": "https://oghmanotes.ie/llms.txt",
    "llms-full": "https://oghmanotes.ie/llms-full.txt",
    "ai-profile": "https://oghmanotes.ie/ai.md",
    "agent-guide": "https://oghmanotes.ie/agents.md",
    "agent-api": "https://oghmanotes.ie/agent-api.json",
    "openapi": "https://oghmanotes.ie/openapi.json",
    "agent-registration": "https://oghmanotes.ie/auth.md",
  },
  openGraph: {
    title: "OghmaNotes",
    description:
      "A study workspace that keeps your notes, files, deadlines, cited answers, flashcards and planning together.",
    url: "https://oghmanotes.ie",
    siteName: "OghmaNotes",
    locale: "en_IE",
    type: "website",
    images: [
      {
        url: "/notes-workspace-ultrawide.png",
        width: 3440,
        height: 1440,
        alt: "OghmaNotes editor interface",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "OghmaNotes",
    description:
      "A study workspace that keeps your notes, files, deadlines, cited answers, flashcards and planning together.",
    images: ["/notes-workspace-ultrawide.png"],
  },
};

// static script to apply theme class before first paint (prevents FOUC)
// safe: hardcoded string, no user input
const THEME_INIT_SCRIPT = `(function(){try{var m=document.cookie.match(/(?:^|; )ogma-theme=([^;]+)/);var t=(m?decodeURIComponent(m[1]):null)||localStorage.getItem('ogma-theme')||'system';var d=t==='dark'||(t==='system'&&matchMedia('(prefers-color-scheme:dark)').matches);var r=document.documentElement;r.classList.remove('dark','light');r.classList.add(d?'dark':'light')}catch(e){}})()`;

export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = await getRequestLocale();
  const signedIn = hasSessionCookie((await cookies()).getAll());

  return (
    <html
      lang={locale}
      dir={isRtlLocale(locale) ? "rtl" : "ltr"}
      className={`${geist.variable} ${geistMono.variable} ${literata.variable} ${literataItalic.variable}`}
      suppressHydrationWarning
    >
      <head>
        {/* theme init script uses hardcoded string only, no user input - safe */}
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        <link
          rel="alternate"
          type="text/markdown"
          href="/info.md"
          title="OghmaNotes compact Markdown info"
        />
        <link
          rel="alternate"
          type="text/markdown"
          href="/ai.md"
          title="OghmaNotes full AI profile"
        />
        <link
          rel="alternate"
          type="text/plain"
          href="/llms.txt"
          title="OghmaNotes llms.txt"
        />
        <link
          rel="service-desc"
          type="application/json"
          href="/openapi.json"
          title="OghmaNotes OpenAPI"
        />
        <link
          rel="alternate"
          type="text/markdown"
          href="/auth.md"
          title="Agent-initiated new-user registration"
        />
        <link
          rel="sitemap"
          type="application/xml"
          href="/agent-sitemap.xml"
          title="OghmaNotes agent sitemap"
        />
      </head>
      <body className="font-sans antialiased bg-background text-text">
        <I18nRootProvider initialLocale={locale}>
          <ThemeProvider>
            <NativeAppBridge />
            <PomodoroTimerController />
            <ServerEventsController signedIn={signedIn} />
            <GlobalSearchRoot />
            <MarketingTracker />
            <WorkspaceLifecycleProvider>
              <CanvasImportNotifications>
                {children}
              </CanvasImportNotifications>
            </WorkspaceLifecycleProvider>
            <Toaster position="bottom-center" />
          </ThemeProvider>
        </I18nRootProvider>
      </body>
    </html>
  );
}
