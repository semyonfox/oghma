import { z } from "zod";
import sql from "@/database/pgsql";
import { ApiError } from "@/lib/api-errors";
import { decrypt, encrypt } from "@/lib/crypto";
import { openRouterKeyErrors } from "@/lib/openrouter-key-status";

export const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";

type KeyErrorStatus = keyof typeof openRouterKeyErrors;
type KeyMetadataRow = {
  openrouter_key_verified_at: Date | null;
  openrouter_key_error: number | null;
};

export class PersonalOpenRouterKeyError extends ApiError {
  constructor(public readonly providerStatus: KeyErrorStatus) {
    super(providerStatus === 401 ? 422 : 402, openRouterKeyErrors[providerStatus]);
  }

  static from(error: unknown): PersonalOpenRouterKeyError | null {
    if (error instanceof PersonalOpenRouterKeyError) return error;
    // the AI SDK wraps a final non-retryable failure if an earlier attempt retried
    if (error instanceof Error && "lastError" in error && error.lastError instanceof PersonalOpenRouterKeyError) {
      return error.lastError;
    }
    return null;
  }
}

export function personalOpenRouterKeyError(status: unknown) {
  return status === 401 || status === 402 ? new PersonalOpenRouterKeyError(status) : null;
}

function keyMetadata(row?: KeyMetadataRow) {
  return {
    configured: Boolean(row),
    lastVerifiedAt: row?.openrouter_key_verified_at?.toISOString() ?? null,
    status: !row
      ? "not-configured"
      : row.openrouter_key_error === 401
        ? "invalid"
        : row.openrouter_key_error === 402
          ? "insufficient-credits"
          : "verified",
  } as const;
}

export async function readOpenRouterKeyStatus(
  userId: string,
  query: (strings: TemplateStringsArray, userId: string) => Promise<KeyMetadataRow[]> = sql,
) {
  const [row] = await query`
    SELECT openrouter_key_verified_at, openrouter_key_error
    FROM app.login
    WHERE user_id = ${userId}::uuid AND is_active AND deleted_at IS NULL
      AND email_verified AND openrouter_key IS NOT NULL
  `;
  return keyMetadata(row);
}

export async function loadEncryptedOpenRouterKey(userId: string): Promise<string | null> {
  const [row] = await sql<{ openrouter_key: string | null }[]>`
    SELECT openrouter_key FROM app.login
    WHERE user_id = ${userId}::uuid AND is_active AND deleted_at IS NULL AND email_verified
  `;
  return row?.openrouter_key ?? null;
}

export function openRouterAuthorization(ciphertext: string, userId: string): string {
  try {
    return `Bearer ${decrypt(ciphertext, userId)}`;
  } catch {
    // an unreadable key is as unusable as one OpenRouter rejects
    throw new PersonalOpenRouterKeyError(401);
  }
}

/** null when the key was removed or replaced since the caller loaded it */
export async function currentOpenRouterKeyState(userId: string, ciphertext: string) {
  const [row] = await sql<{ flagged: boolean }[]>`
    SELECT openrouter_key_error IS NOT NULL AS flagged FROM app.login
    WHERE user_id = ${userId}::uuid AND openrouter_key = ${ciphertext}
  `;
  return row ?? null;
}

export async function clearOpenRouterKeyFailure(userId: string, ciphertext: string) {
  await sql`
    UPDATE app.login SET openrouter_key_error = NULL
    WHERE user_id = ${userId}::uuid AND openrouter_key = ${ciphertext}
      AND openrouter_key_error IS NOT NULL
  `;
}

export async function recordOpenRouterKeyFailure(
  userId: string,
  ciphertext: string,
  { providerStatus }: PersonalOpenRouterKeyError,
) {
  // delayed provider responses must not update a replacement key
  await sql`
    UPDATE app.login SET openrouter_key_error = ${providerStatus}
    WHERE user_id = ${userId}::uuid AND openrouter_key = ${ciphertext}
      AND openrouter_key_error IS DISTINCT FROM ${providerStatus}
  `;
}

const keyInfoSchema = z.object({
  data: z.object({
    is_management_key: z.boolean().optional(),
    limit_remaining: z.number().nullable().optional(),
  }),
});

async function verifyKey(authorization: string): Promise<PersonalOpenRouterKeyError | null> {
  const unavailable = new ApiError(502, "Could not test your OpenRouter key. Try again.");
  try {
    const response = await fetch(`${OPENROUTER_BASE_URL}/key`, {
      headers: { Authorization: authorization },
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      const failure = personalOpenRouterKeyError(response.status);
      if (failure) return failure;
      throw unavailable;
    }

    const info = keyInfoSchema.safeParse(await response.json());
    if (!info.success) throw unavailable;
    if (info.data.data.is_management_key) return new PersonalOpenRouterKeyError(401);
    if ((info.data.data.limit_remaining ?? Infinity) <= 0) return new PersonalOpenRouterKeyError(402);
    return null;
  } catch {
    throw unavailable;
  }
}

export async function saveOpenRouterKey(userId: string, key: string) {
  const failure = await verifyKey(`Bearer ${key}`);
  if (failure) throw failure;

  const ciphertext = encrypt(key, userId);
  const [row] = await sql<KeyMetadataRow[]>`
    UPDATE app.login
    SET openrouter_key = ${ciphertext}, openrouter_key_verified_at = NOW(), openrouter_key_error = NULL
    WHERE user_id = ${userId}::uuid AND is_active AND deleted_at IS NULL AND email_verified
    RETURNING openrouter_key_verified_at, openrouter_key_error
  `;
  if (!row) throw new ApiError(401, "Unauthorized");
  return keyMetadata(row);
}

export async function testOpenRouterKey(userId: string) {
  const ciphertext = await loadEncryptedOpenRouterKey(userId);
  if (!ciphertext) throw new ApiError(404, "Add an OpenRouter key before testing it.");

  const failure = await verifyKey(openRouterAuthorization(ciphertext, userId));
  const [row] = await sql<KeyMetadataRow[]>`
    UPDATE app.login
    SET openrouter_key_error = ${failure?.providerStatus ?? null}::smallint,
        openrouter_key_verified_at = CASE WHEN ${failure === null}
          THEN NOW() ELSE openrouter_key_verified_at END
    WHERE user_id = ${userId}::uuid AND is_active AND deleted_at IS NULL
      AND email_verified AND openrouter_key = ${ciphertext}
    RETURNING openrouter_key_verified_at, openrouter_key_error
  `;
  if (!row) throw new ApiError(409, "Your OpenRouter key changed. Test the current key again.");
  return keyMetadata(row);
}

export async function removeOpenRouterKey(userId: string) {
  await sql`
    UPDATE app.login
    SET openrouter_key = NULL, openrouter_key_verified_at = NULL, openrouter_key_error = NULL
    WHERE user_id = ${userId}::uuid
  `;
  return keyMetadata();
}
