import {
  useState,
  useRef,
  useEffect,
  type Dispatch,
  type SetStateAction,
} from "react";
import { z } from "zod";
import { useCanvasImportOwner } from "@/components/canvas/canvas-import-notifications";
import { LS_FORBIDDEN, LS_SYNCED } from "./canvas-helpers";
import { readActiveJobId, storeActiveJobId } from "@/lib/canvas/active-job";
import { toFriendlyCanvasError } from "@/lib/friendly-errors";
import { canvasImportEstimateSchema, type CanvasImportEstimate } from "@/lib/canvas/import-estimate";
import useNoteTreeStore from "@/lib/notes/state/tree";

interface UseCanvasImportParams {
  selectedCourseIds: string[];
  courses: {
    id: string;
    name: string;
    course_code: string;
    term?: string | { id?: string; name?: string } | null;
    canvasStatus?: string;
  }[];
  forbiddenCourses: Record<string, boolean>;
  setForbiddenCourses: Dispatch<SetStateAction<Record<string, boolean>>>;
  syncedCourses: Record<string, boolean>;
  setSyncedCourses: Dispatch<SetStateAction<Record<string, boolean>>>;
  setConnectionError: Dispatch<SetStateAction<string | null>>;
  t: (key: string) => string;
}

const trashFoldersSchema = z
  .array(z.object({ rootId: z.string(), title: z.string(), deletedAt: z.string() }))
  .min(1);

const activeJobSchema = z.object({ jobId: z.string(), status: z.string() });

const conflictSchema = z
  .object({ code: z.unknown(), estimate: z.unknown(), folders: z.unknown(), activeJob: z.unknown() })
  .partial()
  .catch({});

interface StartRequest {
  url: string;
  body?: Record<string, unknown>;
}

interface PendingTrash extends StartRequest {
  folders: z.infer<typeof trashFoldersSchema>;
}

interface PendingReplacement extends StartRequest {
  jobId: string;
  status: string;
}

interface ActionFence {
  signal: AbortSignal;
  treeGeneration: number;
}

function jobIdFrom(value: unknown): string | null {
  if (!value || typeof value !== "object" || !("jobId" in value)) return null;
  return typeof value.jobId === "string" ? value.jobId : null;
}

const jobTypeFor = (url: string) => (url === "/api/canvas/sync" ? "sync" : "import");

export default function useCanvasImport({
  selectedCourseIds,
  courses,
  forbiddenCourses,
  setForbiddenCourses,
  syncedCourses,
  setSyncedCourses,
  setConnectionError,
  t,
}: UseCanvasImportParams) {
  const owner = useCanvasImportOwner();
  const [pendingEstimate, setPendingEstimate] =
    useState<{ estimate: CanvasImportEstimate; body: Record<string, unknown> } | null>(null);
  const [importRequest, setImportRequest] = useState<"estimating" | "starting" | null>(null);
  const [isStartingSync, setIsStartingSync] = useState(false);
  const [pendingReplacement, setPendingReplacement] =
    useState<PendingReplacement | null>(null);
  const [pendingTrash, setPendingTrash] = useState<PendingTrash | null>(null);
  const [isRestoring, setIsRestoring] = useState(false);
  const [isReplacing, setIsReplacing] = useState(false);
  const mountedRef = useRef(false);
  const handledTerminalJobIdsRef = useRef(new Set<string>());
  const latestStateRef = useRef({
    courses,
    forbiddenCourses,
    selectedCourseIds,
    syncedCourses,
  });

  useEffect(() => {
    latestStateRef.current = {
      courses,
      forbiddenCourses,
      selectedCourseIds,
      syncedCourses,
    };
  }, [courses, forbiddenCourses, selectedCourseIds, syncedCourses]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const beginAction = (): ActionFence => ({
    signal: new AbortController().signal,
    treeGeneration: useNoteTreeStore.getState().generation,
  });

  const actionIsCurrent = (action: ActionFence): boolean => {
    return (
      mountedRef.current &&
      useNoteTreeStore.getState().generation === action.treeGeneration
    );
  };

  const requireCurrentAction = (action: ActionFence): void => {
    if (!actionIsCurrent(action)) {
      throw new DOMException("Canvas action is stale", "AbortError");
    }
  };

  const runAction = async (
    work: (action: ActionFence) => Promise<void>,
    { setBusy, mayStart = true, failure = toFriendlyCanvasError("network") }: {
      setBusy?: (busy: boolean) => void;
      mayStart?: boolean;
      failure?: string;
    } = {},
  ) => {
    const action = beginAction();
    setBusy?.(true);
    await work(action).catch(() => {
      if (actionIsCurrent(action)) {
        setConnectionError(failure);
      } else if (mayStart && useNoteTreeStore.getState().generation === action.treeGeneration) {
        void owner.checkStatus();
      }
    });
    if (actionIsCurrent(action)) setBusy?.(false);
  };

  useEffect(() => {
    const snapshot = owner.statusSnapshot;
    if (!snapshot) return;

    const nextForbidden = { ...latestStateRef.current.forbiddenCourses };
    let forbiddenChanged = false;
    for (const log of snapshot.recentLogs ?? []) {
      if (log.status !== "forbidden" || log.courseSection || log.courseId == null) continue;
      const courseId = String(log.courseId);
      if (nextForbidden[courseId]) continue;
      nextForbidden[courseId] = true;
      forbiddenChanged = true;
    }
    if (forbiddenChanged) {
      latestStateRef.current.forbiddenCourses = nextForbidden;
      setForbiddenCourses(nextForbidden);
      localStorage.setItem(LS_FORBIDDEN, JSON.stringify(nextForbidden));
    }

    const latestJob = snapshot.latestJob;
    if (!latestJob?.jobId || snapshot.activeJob) return;
    if (handledTerminalJobIdsRef.current.has(latestJob.jobId)) return;
    handledTerminalJobIdsRef.current.add(latestJob.jobId);

    if (latestJob.status === "complete" && snapshot.progress) {
      const nextSynced = { ...latestStateRef.current.syncedCourses };
      const failedCourseIds = new Set(snapshot.issues?.failedCourses ?? (snapshot.recentLogs ?? [])
        .filter((log) => log.status === "error" && log.courseId != null)
        .map((log) => String(log.courseId)));
      for (const course of latestStateRef.current.courses) {
        if (
          course.canvasStatus !== "inaccessible" &&
          course.canvasStatus !== "unavailable" &&
          latestStateRef.current.selectedCourseIds.includes(String(course.id))
        ) {
          nextSynced[String(course.id)] = !failedCourseIds.has(String(course.id));
        }
      }
      latestStateRef.current.syncedCourses = nextSynced;
      setSyncedCourses(nextSynced);
      localStorage.setItem(LS_SYNCED, JSON.stringify(nextSynced));
    } else if (latestJob.status === "failed") {
      setConnectionError(toFriendlyCanvasError(latestJob.errorMessage));
    } else if (latestJob.status === "cancelled") {
      setConnectionError(t("Import stopped"));
    }
  }, [
    owner.statusSnapshot,
    setConnectionError,
    setForbiddenCourses,
    setSyncedCourses,
    t,
  ]);

  const beginJob = (jobId: string, jobType: string, action: ActionFence) => {
    requireCurrentAction(action);
    storeActiveJobId(jobId);
    owner.trackJob(jobId, jobType);
  };

  const requestStart = async (
    action: ActionFence,
    url: string,
    body?: Record<string, unknown>,
    expectedJobId?: string,
  ) => {
    const target =
      expectedJobId && url === "/api/canvas/sync"
        ? `${url}?expectedActiveJobId=${encodeURIComponent(expectedJobId)}`
        : url;
    const payload =
      expectedJobId && url !== "/api/canvas/sync"
        ? { ...body, expectedActiveJobId: expectedJobId }
        : body;
    const response = await fetch(target, {
      method: "POST",
      signal: action.signal,
      ...(payload
        ? {
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          }
        : {}),
    });
    requireCurrentAction(action);

    if (response.status !== 409) return response;
    const conflict = conflictSchema.parse(await response.clone().json());
    requireCurrentAction(action);
    if (conflict.code === "canvas_import_approval_required" && conflict.estimate !== undefined && body) {
      setPendingEstimate({ estimate: canvasImportEstimateSchema.parse(conflict.estimate), body: payload ?? body });
      setPendingReplacement(null);
      setPendingTrash(null);
    } else if (conflict.code === "canvas_folders_in_trash" && Array.isArray(conflict.folders)) {
      setPendingTrash({ url: target, body: payload, folders: trashFoldersSchema.parse(conflict.folders) });
      setPendingReplacement(null);
    } else if (conflict.activeJob !== undefined) {
      const active = activeJobSchema.safeParse(conflict.activeJob);
      if (active.success) {
        setPendingReplacement({ url, body, ...active.data });
        owner.trackJob(active.data.jobId, jobTypeFor(url));
      } else {
        setPendingReplacement(null);
        setConnectionError(t("The active import changed. Please try again."));
      }
    }
    return response;
  };

  const startJob = async (
    action: ActionFence,
    { url, body }: StartRequest,
    jobType: string,
    expectedJobId?: string,
  ): Promise<boolean> => {
    const response = await requestStart(action, url, body, expectedJobId);
    const jobId = jobIdFrom(await response.json());
    requireCurrentAction(action);
    if (response.ok && jobId) {
      beginJob(jobId, jobType, action);
      return true;
    }
    if (response.status !== 409) {
      setConnectionError(t("Could not start the import. Please try again."));
    }
    return false;
  };

  const handleTrashChoice = async (restore: boolean) => {
    if (!pendingTrash || isRestoring) return;
    await runAction(
      async (action) => {
        if (restore) {
          for (const folder of pendingTrash.folders) {
            const response = await fetch("/api/trash", {
              method: "POST",
              signal: action.signal,
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                action: "restore",
                id: folder.rootId,
                expectedDeletedAt: folder.deletedAt,
              }),
            });
            requireCurrentAction(action);
            if (response.status === 404 || response.status === 409) break;
            if (!response.ok) throw new Error("Restore failed");
            setPendingTrash((current) =>
              current && {
                ...current,
                folders: current.folders.filter((item) => item.rootId !== folder.rootId),
              },
            );
            await useNoteTreeStore.getState().refreshTreePaths([[folder.rootId]]);
            requireCurrentAction(action);
          }
        }

        const response = await requestStart(action, pendingTrash.url, {
          ...pendingTrash.body,
          keepTrashedFolders: !restore,
        });
        const result: unknown = await response.json();
        if (response.status === 409) {
          if (conflictSchema.parse(result).code !== "canvas_folders_in_trash") setPendingTrash(null);
          return;
        }
        requireCurrentAction(action);
        const jobId = jobIdFrom(result);
        if (!response.ok || !jobId) throw new Error("Import failed");
        setPendingTrash(null);
        setConnectionError(null);
        beginJob(jobId, "import", action);
      },
      {
        setBusy: setIsRestoring,
        failure: t("Could not restore the folders and start the import. Please try again."),
      },
    );
  };

  const confirmReplacement = async () => {
    if (!pendingReplacement || isReplacing) return;
    await runAction(async (action) => {
      const { url, jobId } = pendingReplacement;
      if (await startJob(action, pendingReplacement, jobTypeFor(url), jobId)) {
        setPendingReplacement(null);
        setConnectionError(null);
      }
    }, { setBusy: setIsReplacing });
  };

  const handleRetry = async () => {
    const sourceJobId = owner.retrySourceJobId;
    if (!sourceJobId) return;
    await runAction(async (action) => {
      await startJob(action, { url: "/api/canvas/retry", body: { sourceJobId } }, "retry");
    });
  };

  const handleImport = async (choice: "estimate" | "start") => {
    if (importRequest) return;
    const url = "/api/canvas/import";
    const selected = courses.filter((course) => selectedCourseIds.includes(String(course.id)));
    const body = choice === "estimate"
      ? { courseIds: selected.map((course) => String(course.id)), estimateOnly: true }
      : pendingEstimate && {
          ...pendingEstimate.body,
          // the user confirmed the preview, so the server needn't walk Canvas again
          approveLargeImport: true,
        };
    if (!body || (choice === "estimate" && selected.length === 0)) return;

    setPendingEstimate(null);
    setConnectionError(null);
    await runAction(async (action) => {
      const response = await requestStart(action, url, body);
      if (response.status === 409) return;
      const data: unknown = await response.json();
      requireCurrentAction(action);
      if (response.status === 401) {
        setConnectionError(t("Your session has expired. Please log in again."));
        return;
      }
      if (!response.ok) {
        const error = data && typeof data === "object" && "error" in data && typeof data.error === "string"
          ? data.error : "import failed";
        setConnectionError(toFriendlyCanvasError(error));
        return;
      }
      if (choice === "estimate") {
        if (latestStateRef.current.selectedCourseIds.join(",") !== selectedCourseIds.join(",")) return;
        setPendingReplacement(null);
        setPendingTrash(null);
        setPendingEstimate({
          estimate: canvasImportEstimateSchema.parse(data),
          body: { courseIds: selected.map((course) => String(course.id)) },
        });
        return;
      }
      const jobId = jobIdFrom(data);
      if (!jobId) throw new Error("Missing Canvas import job ID");
      beginJob(jobId, "import", action);
    }, {
      setBusy: (busy) =>
        setImportRequest(busy ? (choice === "estimate" ? "estimating" : "starting") : null),
      mayStart: choice === "start",
    });
  };

  const handleSync = async () => {
    await runAction(async (action) => {
      const response = await requestStart(action, "/api/canvas/sync");
      if (response.status === 409) return;
      const data = (await response.json()) as {
        queued?: boolean;
        jobId?: string;
        error?: string;
        reason?: string;
      };
      requireCurrentAction(action);
      if (response.status === 401) {
        setConnectionError(t("Your session has expired. Please log in again."));
        return;
      }
      if (!response.ok || !data.queued || typeof data.jobId !== "string") {
        setConnectionError(
          toFriendlyCanvasError(data.error ?? data.reason ?? "sync failed"),
        );
        return;
      }
      beginJob(data.jobId, "sync", action);
    }, { setBusy: setIsStartingSync });
  };

  const handleCancel = async () => {
    const jobId = owner.statusSnapshot?.activeJob?.jobId ?? readActiveJobId();
    if (!jobId) return;
    await runAction(async (action) => {
      const response = await fetch(
        `/api/canvas/import?jobId=${encodeURIComponent(jobId)}`,
        { method: "DELETE", signal: action.signal },
      );
      requireCurrentAction(action);
      if (response.status === 409) {
        setConnectionError(t("The active import changed. Please try again."));
      } else if (response.ok) {
        await owner.checkStatus();
      }
    });
  };

  return {
    pendingReplacement,
    setPendingReplacement,
    confirmReplacement,
    isReplacing,
    pendingTrash,
    setPendingTrash,
    handleTrashChoice,
    isRestoring,
    pendingEstimate,
    dismissEstimate: () => setPendingEstimate(null),
    importRequest,
    jobStatus: owner.statusSnapshot?.activeJob?.status,
    discovery: owner.discovery,
    terminalStatus: owner.terminalStatus,
    retrySourceJobId: owner.retrySourceJobId,
    handleRetry,
    isImporting: owner.isImporting,
    isDiscovering: owner.isDiscovering,
    importSummary: owner.importSummary,
    progress: owner.progress,
    recentLogs: owner.recentLogs,
    isSyncing:
      isStartingSync ||
      (owner.isImporting && owner.progress?.jobType === "sync"),
    estimatedSecsRemaining: owner.estimatedSecsRemaining,
    handleImport,
    handleSync,
    handleCancel,
    resetStatus: owner.resetStatus,
  };
}
