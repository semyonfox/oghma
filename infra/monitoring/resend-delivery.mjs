import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const cutoff = Date.now() - 24 * 60 * 60 * 1000;
const failedOutcomes = new Set(["failed", "bounced", "suppressed"]);

async function countDeliveryFailures(apiKey, sender) {
  const url = new URL("https://api.resend.com/emails?limit=100");
  let failures = 0;
  let previousCursor;

  for (let page = 0; page < 5; page++) {
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${apiKey}` },
      redirect: "error",
      signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) throw new Error(`http_${response.status}`);

    const result = await response.json();
    if (!Array.isArray(result?.data) || typeof result.has_more !== "boolean") {
      throw new Error("invalid_page");
    }

    for (const email of result.data) {
      const sentAt = Date.parse(email?.created_at);
      if (
        !Number.isFinite(sentAt) ||
        typeof email.from !== "string" ||
        typeof email.id !== "string" ||
        typeof email.last_event !== "string"
      ) {
        throw new Error("invalid_email");
      }
      if (sentAt < cutoff) return failures;

      const from = (email.from.match(/<([^<>]+)>\s*$/)?.[1] ?? email.from)
        .trim()
        .toLowerCase();
      if (from === sender && failedOutcomes.has(email.last_event)) failures++;
    }

    if (!result.has_more) return failures;
    const cursor = result.data.at(-1)?.id;
    if (!cursor || cursor === previousCursor) throw new Error("invalid_cursor");
    url.searchParams.set("after", cursor);
    previousCursor = cursor;
    await delay(1000);
  }
  throw new Error("page_limit_reached");
}

try {
  const sender = process.env.RESEND_MONITOR_FROM?.trim().toLowerCase();
  const credentials = process.env.CREDENTIALS_DIRECTORY;
  if (!sender || !credentials) throw new Error("configuration_missing");

  const apiKey = (
    await readFile(join(credentials, "resend-api-key"), "utf8")
  ).trim();
  if (!apiKey) throw new Error("configuration_missing");
  const failures = await countDeliveryFailures(apiKey, sender);
  console.log(`resend_delivery_failures=${failures}`);
} catch (error) {
  // only our fixed codes and HTTP statuses can reach the journal
  const reason = error instanceof Error ? error.message : "";
  const safeReason =
    /^(configuration_missing|http_\d{3}|invalid_page|invalid_email|invalid_cursor|page_limit_reached)$/.test(
      reason,
    )
      ? reason
      : "probe_failed";
  console.error(`resend_delivery_check_error=${safeReason}`);
  process.exitCode = 1;
}
