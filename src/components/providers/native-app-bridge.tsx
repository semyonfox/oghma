"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import {
  getNativeAppBridge,
  postNativeTheme,
  postNativeOfflineAccount,
  syncNativeOfflineAccount,
  supportsNativeOffline,
  supportsNativeReminders,
  syncNativeReminders,
} from "@/lib/native-app";

function currentTheme(): "dark" | "light" {
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

export default function NativeAppBridge() {
  const pathname = usePathname();
  useEffect(() => {
    if (!supportsNativeOffline()) return;
    if (pathname === "/login" || pathname === "/register") {
      postNativeOfflineAccount(null);
      return;
    }
    const controller = new AbortController();
    // An unavailable server must not erase deliberately downloaded notes.
    void syncNativeOfflineAccount(controller.signal).catch(() => {});
    return () => controller.abort();
  }, [pathname]);
  const signedOut = pathname === "/login" || pathname === "/register";
  useEffect(() => {
    if (signedOut || !supportsNativeReminders()) return;
    const controller = new AbortController();
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      void syncNativeOfflineAccount(controller.signal)
        .then(syncNativeReminders)
        .catch(() => {});
    };
    refresh();
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("oghma:time-block-changed", refresh);
    return () => {
      controller.abort();
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("oghma:time-block-changed", refresh);
    };
  }, [signedOut]);
  useEffect(() => {
    if (!getNativeAppBridge()) return;
    const root = document.documentElement;
    const notifyTheme = () => postNativeTheme(currentTheme());

    notifyTheme();
    const observer = new MutationObserver(notifyTheme);
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });

    return () => observer.disconnect();
  }, []);

  return null;
}
