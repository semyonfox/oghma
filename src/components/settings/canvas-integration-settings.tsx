"use client";

import { useState, useEffect, useEffectEvent, useRef } from "react";
import { ExclamationCircleIcon } from "@heroicons/react/24/outline";
import useI18n from "@/lib/notes/hooks/use-i18n";
import {
  LS_SELECTED,
  LS_ERRORS,
  LS_ACTIVE_JOB,
  LS_FORBIDDEN,
  LS_SYNCED,
  CheckCircleIcon,
} from "./canvas/canvas-helpers";
import CanvasConnectionForm from "./canvas/canvas-connection-form";
import {
  dangerOutlineBtnClass,
  errorTextClass,
  ghostBtnClass,
  saveBtnClass,
  secondaryBtnClass,
  successTextClass,
  warningTextClass,
} from "./settings-utils";
import CanvasProgressPanel from "./canvas/canvas-progress-panel";
import CanvasCourseSelector from "./canvas/canvas-course-selector";
import useCanvasImport from "./canvas/use-canvas-import";
import { toFriendlyCanvasConnectError, toFriendlyCanvasError } from "@/lib/friendly-errors";
import {
  reportTelemetry,
} from "@/lib/marketing/client";

type Course = {
  id: string;
  name: string;
  course_code: string;
  term?: string | { id?: string; name?: string } | null;
  historical?: boolean;
  modules?: unknown[];
  canvasStatus?: string;
  canvasStatusReason?: string;
};

function readStored(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    localStorage.removeItem(key);
    return null;
  }
}

function readStoredFlags<T extends string | boolean>(
  key: string,
  isValue: (value: unknown) => value is T,
): Record<string, T> {
  const stored = readStored(key);
  if (typeof stored !== "object" || stored === null || Array.isArray(stored)) return {};
  return Object.fromEntries(
    Object.entries(stored).filter((entry): entry is [string, T] => isValue(entry[1])),
  );
}

const isString = (value: unknown): value is string => typeof value === "string";
const isTrue = (value: unknown): value is boolean => value === true;

// a saved selection survives reconnects, but only for courses still listed;
// historical courses are always preselected so a resync keeps them
// canvas won't serve these, so they can never be selected for import
function isSelectable(course: Course): boolean {
  return course.canvasStatus !== "inaccessible" && course.canvasStatus !== "unavailable";
}

function initialSelection(allCourses: Course[]): string[] {
  const courses = allCourses.filter(isSelectable);
  const listedIds = courses.map((course) => String(course.id));
  const saved = readStored(LS_SELECTED);
  const selected = Array.isArray(saved)
    ? saved.map(String).filter((id) => listedIds.includes(id))
    : listedIds;
  const historicalIds = courses
    .filter((course) => course.historical)
    .map((course) => String(course.id));
  return Array.from(new Set(selected.concat(historicalIds)));
}

/**
 * CanvasIntegrationSettings
 *
 * Handles the full Canvas LMS connection flow on the settings page.
 * Progress is persisted in localStorage so navigating away and back
 * does not lose the active import state.
 */
export default function CanvasIntegrationSettings() {
  const { t } = useI18n();

  // Connection form state
  const [domain, setDomain] = useState("");
  const [isConnecting, setIsConnecting] = useState(false);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const tokenInputRef = useRef<HTMLInputElement>(null);

  // Post-connection state
  const [isConnected, setIsConnected] = useState(false);
  const [connectedDomain, setConnectedDomain] = useState("");
  const [contentImport, setContentImport] = useState(false);
  const [courses, setCourses] = useState<Course[]>([]);
  const [selectedCourseIds, setSelectedCourseIds] = useState<string[]>([]);
  const [courseErrors, setCourseErrors] = useState<Record<string, string>>({});

  // Startup check
  const [isCheckingConnection, setIsCheckingConnection] = useState(true);
  const [connectionWarning, setConnectionWarning] = useState<string | null>(null);
  const [courseDiscoveryDegraded, setCourseDiscoveryDegraded] = useState(false);
  const [syncAvailable, setSyncAvailable] = useState(false);
  const [syncChecked, setSyncChecked] = useState(false);

  // Per-course status tracking (persisted in localStorage)
  const [forbiddenCourses, setForbiddenCourses] = useState<Record<string, boolean>>({}); // { [courseId]: true }
  const [syncedCourses, setSyncedCourses] = useState<Record<string, boolean>>({}); // { [courseId]: true }

  // UI state
  const [courseListOpen, setCourseListOpen] = useState(true);
  const [isDownloadingCanvasFiles, setIsDownloadingCanvasFiles] =
    useState(false);

  // import/polling state (custom hook)
  const {
    pendingReplacement, setPendingReplacement, confirmReplacement, isReplacing,
    pendingTrash, setPendingTrash, handleTrashChoice, isRestoring,
    discovery, terminalStatus, retrySourceJobId, handleRetry,
    isImporting,
    isDiscovering,
    importSummary,
    progress,
    recentLogs,
    isSyncing,
    markerColdStarting,
    estimatedSecsRemaining,
    handleImport,
    pendingEstimate, dismissEstimate, importRequest, jobStatus,
    handleSync,
    handleCancel,
    resetStatus,
  } = useCanvasImport({
    selectedCourseIds,
    courses,
    forbiddenCourses,
    setForbiddenCourses,
    syncedCourses,
    setSyncedCourses,
    setConnectionError,
    t,
  });

  // a one-time check on mount, reading the latest translations
  const checkConnection = useEffectEvent(async () => {
    const run = async () => {
      const res = await fetch("/api/canvas/connect");
      if (res.status === 401) {
        setConnectionWarning(
          t("Your session has expired. Please log in again."),
        );
        return;
      }
      const data = await res.json() as {
        connected?: boolean;
        connectionState?:
          | "connected"
          | "not-configured"
          | "needs-reconnection"
          | "temporarily-unavailable";
        domain?: string;
        courses?: Course[];
        forbiddenCourseIds?: Array<string | number>;
        courseDiscoveryDegraded?: boolean;
        contentImport?: boolean;
      };

      if (res.ok && data.connected) {
        setIsConnected(true);
        setConnectedDomain(data.domain ?? "");
        setContentImport(data.contentImport === true);
        setCourses(data.courses ?? []);
        setCourseDiscoveryDegraded(Boolean(data.courseDiscoveryDegraded));

        // use server-side forbidden courses as source of truth
        const serverForbidden: Record<string, boolean> = {};
        if (Array.isArray(data.forbiddenCourseIds)) {
          for (const id of data.forbiddenCourseIds)
            serverForbidden[String(id)] = true;
          setForbiddenCourses(serverForbidden);
          localStorage.setItem(LS_FORBIDDEN, JSON.stringify(serverForbidden));
        } else {
          // Older servers did not expose this contract. Do not reuse stale
          // client state as if it were a server-confirmed restriction.
          setForbiddenCourses({});
          localStorage.removeItem(LS_FORBIDDEN);
        }

        setSelectedCourseIds(initialSelection(data.courses ?? []));

        fetch("/api/canvas/sync")
          .then((r) => r.json())
          .then((d: { available?: boolean }) => {
            setSyncAvailable(d.available ?? false);
          })
          .catch(() => {})
          .finally(() => setSyncChecked(true));

      } else if (res.ok && data.connectionState === "needs-reconnection") {
        setDomain(data.domain ?? "");
        setConnectionWarning(
          t("Your Canvas token is invalid or expired. Please reconnect."),
        );
      } else if (res.ok && data.connectionState === "not-configured") {
        setConnectionWarning(null);
      } else {
        setDomain(data.domain ?? "");
        setConnectionWarning(
          t("Could not check Canvas right now. Reload this page to try again."),
        );
      }
    };
    await run()
      .catch(() => {
        setConnectionWarning(
          t("Could not check Canvas right now. Reload this page to try again."),
        );
      })
      .finally(() => {
        setIsCheckingConnection(false);
      });
  });

  // ── On mount: restore state + check connection ────────────────────────────
  useEffect(() => {
    setCourseErrors(readStoredFlags(LS_ERRORS, isString));
    setSyncedCourses(readStoredFlags(LS_SYNCED, isTrue));
    void checkConnection();
  }, []);

  // ── Persist selected courses whenever they change ────────────────────────
  useEffect(() => {
    if (isCheckingConnection || !isConnected) return;
    localStorage.setItem(LS_SELECTED, JSON.stringify(selectedCourseIds));
  }, [isCheckingConnection, isConnected, selectedCourseIds]);

  const handleConnect = async () => {
    const rawToken = tokenInputRef.current?.value?.trim() ?? "";
    if (isConnecting || !domain || !rawToken) return;

    setIsConnecting(true);
    setConnectionError(null);

    const run = async () => {
      const token = rawToken;
      if (tokenInputRef.current) {
        tokenInputRef.current.value = "";
      }

      const res = await fetch("/api/canvas/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ domain, token }),
      });

      const data = await res.json() as {
        courses?: Course[];
        error?: string;
        courseDiscoveryDegraded?: boolean;
        contentImport?: boolean;
      };

      if (!res.ok) {
        reportTelemetry({ kind: "error", name: "request_failed", route: "settings" });
        setConnectionError(toFriendlyCanvasConnectError(data.error));
        return;
      }

      reportTelemetry({ kind: "count", name: "action_completed", route: "settings" });
      setIsConnected(true);
      setConnectionWarning(null);
      setConnectedDomain(domain);
      setContentImport(data.contentImport === true);
      setCourses(data.courses ?? []);
      setCourseDiscoveryDegraded(Boolean(data.courseDiscoveryDegraded));

      setSelectedCourseIds(initialSelection(data.courses ?? []));
    };
    await run()
      .catch(() => {
        reportTelemetry({ kind: "error", name: "request_failed", route: "settings" });
        setConnectionError(toFriendlyCanvasError("network"));
      })
      .finally(() => {
        setIsConnecting(false);
      });
  };

  const handleDisconnect = async () => {
    // only forget local state once the server has dropped the token, otherwise
    // the page would show disconnected while imports can still use it
    const disconnected = await fetch("/api/canvas/connect", { method: "DELETE" })
      .then((response) => response.ok)
      .catch(() => false);
    if (!disconnected) {
      setConnectionError(toFriendlyCanvasError("network"));
      return;
    }
    resetStatus();
    setIsConnected(false);
    setConnectionWarning(null);
    setConnectedDomain("");
    setCourses([]);
    setCourseDiscoveryDegraded(false);
    setSelectedCourseIds([]);
    dismissEstimate();
    setDomain("");
    if (tokenInputRef.current) {
      tokenInputRef.current.value = "";
    }
    localStorage.removeItem(LS_SELECTED);
    localStorage.removeItem(LS_ERRORS);
    localStorage.removeItem(LS_ACTIVE_JOB);
    localStorage.removeItem(LS_FORBIDDEN);
    localStorage.removeItem(LS_SYNCED);
    setCourseErrors({});
    setForbiddenCourses({});
    setSyncedCourses({});
  };

  const handleDownloadCanvasFiles = async () => {
    setIsDownloadingCanvasFiles(true);
    setConnectionError(null);

    const run = async () => {
      const selectedCourses =
        selectedCourseIds.length > 0
          ? courses
              .filter(
                (course) =>
                  selectedCourseIds.includes(String(course.id)),
              )
              .map((c) => ({
                id: String(c.id),
                name: c.name,
                course_code: c.course_code,
                term: c.term ?? null,
              }))
          : null;

      if (selectedCourseIds.length > 0 && selectedCourses?.length === 0) {
        return;
      }

      const res = await fetch("/api/canvas/download", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          selectedCourses ? { courseIds: selectedCourses } : {},
        ),
      });

      if (!res.ok) {
        let message = "download failed";
        const attempt = async () => {
          const data = await res.json();
          message = data.error ?? message;
        };
        await attempt()
          .catch(() => {

          });
        setConnectionError(toFriendlyCanvasError(message));
        return;
      }

      const blob = await res.blob();
      const disposition = res.headers.get("Content-Disposition") ?? "";
      const filename =
        disposition.match(/filename="([^"]+)"/)?.[1] ?? "canvas-files.zip";
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
    };
    await run()
      .catch(() => {
        setConnectionError(toFriendlyCanvasError("network"));
      })
      .finally(() => {
        setIsDownloadingCanvasFiles(false);
      });
  };

  const toggleCourse = (courseId: string | number) => {
    const id = String(courseId);
    const course = courses.find((item) => String(item.id) === id);
    if (!course || !isSelectable(course)) return;
    setSelectedCourseIds((prev) =>
      prev.includes(id)
        ? prev.filter((selectedId) => selectedId !== id)
        : [...prev, id],
    );
  };

  const toggleSelectAll = () => {
    const listedIds = courses.filter(isSelectable).map((course) => String(course.id));
    const allSelected =
      listedIds.length > 0 &&
      listedIds.every((id) => selectedCourseIds.includes(id));
    if (allSelected) {
      setSelectedCourseIds([]);
    } else {
      setSelectedCourseIds(listedIds);
    }
  };

  const getCourseStatus = (courseId: string | number): { status: "syncing" | "forbidden" | "error" | "checking" | "outOfSync" | "synced" | "idle"; error?: string } => {
    const id = String(courseId);
    if ((isImporting || isSyncing) && selectedCourseIds.includes(id)) {
      return { status: "syncing" };
    }
    // forbidden badge is permanent — shown even when not importing
    if (forbiddenCourses[id]) {
      return { status: "forbidden" };
    }
    if (courseErrors[id]) {
      return { status: "error", error: courseErrors[id] };
    }
    if (syncedCourses[id]) {
      // while the forbidden list + sync availability are still loading, show a
      // neutral "checking" tag instead of prematurely flashing out-of-sync
      if (!syncChecked) {
        return { status: "checking" };
      }
      // a course with no modules/files has nothing to sync — never "out of sync"
      const course = courses.find((c) => String(c.id) === id);
      // Course previews deliberately omit eager module discovery for large
      // enrollment histories. In that case, keep the normal resync affordance.
      const hasContent =
        course?.modules === undefined || course.modules.length > 0;
      return {
        status: syncAvailable && hasContent ? "outOfSync" : "synced",
        error: undefined,
      };
    }
    return { status: "idle" };
  };

  // ── Render ───────────────────────────────────────────────────────────────

  if (isCheckingConnection) {
    return (
      <div role="status" className="text-sm text-text-tertiary">
        {t("Checking Canvas connection...")}
      </div>
    );
  }

  const showProgress = (isImporting || importSummary) && progress;
  const selectedCourseCount = courses.filter(
    (course) =>
      selectedCourseIds.includes(String(course.id)),
  ).length;

  return (
    <div className="grid grid-cols-1 gap-y-6">
      {/* ── Connection status badge ────────────────────────────────── */}
      {isConnected && (
        <div className={`flex items-center gap-2 text-sm ${successTextClass}`}>
          <CheckCircleIcon className="size-4 shrink-0" />
          <span>
            {t("Connected to")}{" "}
            <span className="font-medium">{connectedDomain}</span>
          </span>
        </div>
      )}

      {/* connection form (when not connected) */}
      {!isConnected && (
        <CanvasConnectionForm
          domain={domain}
          setDomain={setDomain}
          tokenInputRef={tokenInputRef}
          isConnecting={isConnecting}
          connectionError={connectionError}
          connectionWarning={connectionWarning}
          onConnect={handleConnect}
        />
      )}

      {/* ── Connected state — course selection ─────────────────────── */}
      {isConnected && (
        <>
          <CanvasCourseSelector
            courses={courses}
            selectedCourseIds={selectedCourseIds}
            onToggleCourse={(id) => { dismissEstimate(); toggleCourse(id); }}
            onToggleSelectAll={() => { dismissEstimate(); toggleSelectAll(); }}
            getCourseStatus={getCourseStatus}
            courseListOpen={courseListOpen}
            setCourseListOpen={setCourseListOpen}
            t={t}
          />

          {courseDiscoveryDegraded && (
            <p className={`text-xs ${warningTextClass}`}>
              {t(
                "Canvas could not list every historical course. Showing the courses it currently exposes.",
              )}
            </p>
          )}

          {/* Import error */}
          {connectionError && (
            <div role="alert" className={`flex items-center gap-2 text-sm ${errorTextClass}`}>
              <ExclamationCircleIcon className="size-4 shrink-0" />
              {connectionError}
            </div>
          )}

          {/* progress panel */}
          {showProgress && (
            <CanvasProgressPanel
              isImporting={isImporting}
              isDiscovering={isDiscovering}
              isSyncing={isSyncing}
              progress={progress}
              importSummary={importSummary}
              recentLogs={recentLogs}
              markerColdStarting={markerColdStarting}
              estimatedSecsRemaining={estimatedSecsRemaining}
              discovery={discovery} terminalStatus={terminalStatus} jobStatus={jobStatus}
            />
          )}

          {contentImport && importRequest && (
            <p role="status" className="text-sm text-text-secondary">
              {importRequest === "estimating" ? t("Checking Canvas for files...") : t("Starting import...")}
            </p>
          )}

          {contentImport && pendingEstimate && (
            <section role="region" aria-labelledby="canvas-estimate-title"
              className="space-y-3 rounded-radius-lg border border-border bg-surface-elevated p-4">
              <h3 id="canvas-estimate-title" className="text-sm font-semibold text-text">
                {t("Canvas import estimate")}
              </h3>
              <p className="text-sm text-text-secondary">
                {t("{count} files estimated for import", { count: pendingEstimate.estimate.files })}
              </p>
              {pendingEstimate.estimate.requiresApproval && (
                <p className={`text-sm ${warningTextClass}`}>
                  {pendingEstimate.estimate.incomplete
                    ? t("Canvas did not return every file list. The import may be larger than shown.")
                    : t("Imports over {limit} files can take a while.", { limit: pendingEstimate.estimate.fileLimit })}
                </p>
              )}
              <ul className="max-h-52 space-y-3 overflow-y-auto text-sm">
                {pendingEstimate.estimate.courses.map((course) => (
                  <li key={course.id}>
                    <h4 className="break-words font-medium text-text">{course.name}</h4>
                    <div className="flex flex-wrap gap-x-3 text-xs text-text-secondary tabular-nums">
                      <span>{course.files} {t("files")}</span>
                      <span>{course.modules} {t("modules")}</span>
                      {course.pages !== null && <span>{t("Canvas pages (ZIP archive)")} {course.pages}</span>}
                    </div>
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap gap-3">
                <button type="button" className={saveBtnClass} onClick={() => void handleImport("start")}>
                  {t("Import now")}
                </button>
                <button type="button" className={ghostBtnClass} onClick={dismissEstimate}>
                  {t("Not now")}
                </button>
              </div>
            </section>
          )}

          {pendingTrash && (
            <section role="alertdialog" aria-modal="false" aria-labelledby="canvas-trash-title"
              className="rounded-radius-lg border border-border bg-surface-elevated p-4 space-y-3">
              <h3 id="canvas-trash-title" className="text-sm font-semibold text-text">{t("Restore folders before importing?")}</h3>
              <p className="text-sm text-text-secondary">
                {t("These folders are in Trash. Restoring them brings back their contents and keeps your existing notes and edits.")}
              </p>
              <ul className="list-disc pl-5 text-sm text-text-secondary">
                {pendingTrash.folders.map((folder) => <li key={folder.rootId}>{folder.title}</li>)}
              </ul>
              <p className="text-xs text-text-tertiary">{t("Keep in Trash imports the remaining available material. Deleted folders stay deleted.")}</p>
              <div className="flex flex-wrap gap-3">
                <button type="button" disabled={isRestoring} onClick={() => void handleTrashChoice(true)}
                  className={saveBtnClass}>
                  {isRestoring ? t("Working...") : t("Restore and import")}
                </button>
                <button type="button" disabled={isRestoring} onClick={() => void handleTrashChoice(false)}
                  className={ghostBtnClass}>{t("Keep in Trash")}</button>
                <button type="button" disabled={isRestoring} onClick={() => setPendingTrash(null)}
                  className={ghostBtnClass}>{t("Cancel")}</button>
              </div>
            </section>
          )}
          {pendingReplacement && (
            <section role="alertdialog" aria-modal="false" aria-labelledby="canvas-replace-title"
              className="rounded-radius-lg border border-border bg-surface-elevated p-4 space-y-3">
              <h3 id="canvas-replace-title" className="text-sm font-semibold text-text">{t("Replace current import?")}</h3>
              <p className="text-sm text-text-secondary">
                {pendingReplacement.status === "discovering" ? t("Discovering files...") :
                  pendingReplacement.status === "queued" ? t("Queued") : t("Importing...")}
              </p>
              <p className="text-sm text-text-secondary">{t("Stops remaining work. Files already imported stay available.")}</p>
              <div className="flex gap-3">
                <button type="button" disabled={isReplacing} onClick={() => void confirmReplacement()}
                  className={saveBtnClass}>
                  {t("Replace current import")}
                </button>
                <button type="button" disabled={isReplacing} onClick={() => setPendingReplacement(null)}
                  className={ghostBtnClass}>
                  {t("Keep current import")}
                </button>
              </div>
            </section>
          )}
          {isImporting && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <button
                type="button"
                onClick={handleCancel}
                aria-describedby="canvas-stop-description"
                className={`shrink-0 ${dangerOutlineBtnClass}`}
              >
                {t("Stop import")}
              </button>
              <p id="canvas-stop-description" className="text-xs text-text-secondary">
                {t("Stops remaining work. Files already imported stay available.")}
              </p>
            </div>
          )}
          {!contentImport && (
            <p className="text-sm text-text-secondary">
              {t("Importing Canvas files into OghmaNotes is paused while we agree it with lecturers. Deadlines still sync to your calendar, and you can upload your own files to Notes.")}
            </p>
          )}
          {/* Action buttons */}
          <div className="flex flex-wrap gap-3">
            {contentImport && <button
                type="button"
                disabled={selectedCourseCount === 0 || isSyncing || Boolean(importRequest) || Boolean(pendingEstimate)}
                onClick={() => void handleImport("estimate")}
                className={saveBtnClass}
              >
                {`${t("Import selected courses")}${selectedCourseCount > 0 ? ` (${selectedCourseCount})` : ""}`}
              </button>}
            <button
              type="button"
              disabled={
                isImporting ||
                isSyncing ||
                isDownloadingCanvasFiles ||
                (selectedCourseIds.length > 0 &&
                  selectedCourseCount === 0)
              }
              onClick={handleDownloadCanvasFiles}
              className={secondaryBtnClass}
            >
              {isDownloadingCanvasFiles
                ? t("Preparing archive...")
                : `${t("Download full Canvas archive")}${
                    selectedCourseCount > 0
                      ? ` (${selectedCourseCount})`
                      : ` (${t("all courses")})`
                  }`}
            </button>
            {contentImport && <button
              type="button"
              disabled={
                isImporting ||
                isSyncing ||
                isDownloadingCanvasFiles ||
                !syncAvailable
              }
              onClick={handleSync}
              className={secondaryBtnClass}
              title={t("Check for new files in previously imported courses")}
            >
              {isSyncing ? t("Checking...") : t("Check for updates")}
            </button>}
            {contentImport && !isImporting && retrySourceJobId && <button type="button" onClick={() => void handleRetry()}
              className={secondaryBtnClass}>
              {t("Retry failed files")}
            </button>}
            <button
              type="button"
              onClick={handleDisconnect}
              className={dangerOutlineBtnClass}
            >
              {t("Disconnect")}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
