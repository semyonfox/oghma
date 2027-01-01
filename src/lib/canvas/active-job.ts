export const LS_ACTIVE_JOB = "canvas_active_job";

export function readActiveJobId(): string | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(LS_ACTIVE_JOB) ?? "null");
    return typeof value === "object" && value !== null && "jobId" in value && typeof value.jobId === "string"
      ? value.jobId
      : null;
  } catch {
    localStorage.removeItem(LS_ACTIVE_JOB);
    return null;
  }
}

export function storeActiveJobId(jobId: string): void {
  localStorage.setItem(LS_ACTIVE_JOB, JSON.stringify({ jobId }));
}
