import logger from "@/lib/logger";

const REPORT_AFTER_ATTEMPTS = 60;

/**
 * After a host reboot the worker can be up before Postgres is. Queued jobs would
 * spend their attempts on it, and a daily maintenance pass that fails is not
 * tried again until the next day. An outage is reported once, after a minute.
 */
export async function waitForDatabase(
  probe: () => Promise<unknown>,
  retryMs = 1_000,
): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await probe();
      if (attempt > 1) logger.info("worker database ready", { count: attempt });
      return;
    } catch (error) {
      if (attempt === 1) logger.info("worker waiting for the database");
      if (attempt === REPORT_AFTER_ATTEMPTS)
        logger.error("worker database unreachable at startup", { error });
    }
    await new Promise((resolve) => setTimeout(resolve, retryMs));
  }
}
