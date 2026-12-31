import sql from "@/database/pgsql";
import { ApiError } from "@/lib/api-errors";
import { decrypt, encrypt } from "@/lib/crypto";
import {
  personalAiMessage,
  personalAiServices,
  PLATFORM_AI,
  type ActiveAi,
  type KeyFailureStatus,
  type PersonalAiFailure,
  type PersonalAiServiceId,
  type PersonalAiState,
} from "@/lib/personal-ai";

/** a problem with the user's own key or service, worded so it can be shown to them */
export class PersonalAiError extends ApiError {
  constructor(
    public readonly service: PersonalAiServiceId,
    public readonly reason: PersonalAiFailure,
  ) {
    // "failed" can be our own bad request, so it stays a server error that gets reported
    super(reason === 402 ? 402 : reason === "failed" ? 502 : 422, personalAiMessage(service, reason));
  }

  static from(error: unknown): PersonalAiError | null {
    if (error instanceof PersonalAiError) return error;
    if (!(error instanceof Error)) return null;
    // the AI SDK wraps the last failure if an earlier attempt retried, and a failure it may retry carries the reason as its cause
    return PersonalAiError.from("lastError" in error ? error.lastError : error.cause);
  }
}

interface KeyRow {
  ai_service: ActiveAi | null;
  openrouter_key: string | null;
  openrouter_key_verified_at: Date | null;
  openrouter_key_error: KeyFailureStatus | null;
  anthropic_key: string | null;
  anthropic_key_verified_at: Date | null;
  anthropic_key_error: KeyFailureStatus | null;
  openai_key: string | null;
  openai_key_verified_at: Date | null;
  openai_key_error: KeyFailureStatus | null;
}

const columns = {
  openrouter: { key: "openrouter_key", verifiedAt: "openrouter_key_verified_at", error: "openrouter_key_error" },
  anthropic: { key: "anthropic_key", verifiedAt: "anthropic_key_verified_at", error: "anthropic_key_error" },
  openai: { key: "openai_key", verifiedAt: "openai_key_verified_at", error: "openai_key_error" },
} as const satisfies Record<PersonalAiServiceId, Record<string, keyof KeyRow>>;

type KeyQuery = (strings: TemplateStringsArray, userId: string) => Promise<KeyRow[]>;

async function readRow(userId: string, query: KeyQuery = sql): Promise<KeyRow | undefined> {
  const [row] = await query`
    SELECT ai_service,
      openrouter_key, openrouter_key_verified_at, openrouter_key_error,
      anthropic_key, anthropic_key_verified_at, anthropic_key_error,
      openai_key, openai_key_verified_at, openai_key_error
    FROM app.login
    WHERE user_id = ${userId}::uuid AND is_active AND deleted_at IS NULL AND email_verified
  `;
  return row;
}

function activeAi(row: KeyRow | undefined): ActiveAi {
  // null is an account from before the choice existed, where a saved key was always used
  const choice = row?.ai_service ?? "openrouter";
  return choice !== PLATFORM_AI && row?.[columns[choice].key] ? choice : PLATFORM_AI;
}

function keyState(row: KeyRow | undefined, service: PersonalAiServiceId): PersonalAiState["keys"][PersonalAiServiceId] {
  const names = columns[service];
  if (!row?.[names.key]) return null;
  return { lastVerifiedAt: row[names.verifiedAt]?.toISOString() ?? null, failure: row[names.error] };
}

export async function readPersonalAiState(userId: string, query?: KeyQuery, tested?: SavedKey): Promise<PersonalAiState> {
  const row = await readRow(userId, query);
  if (tested && row?.[columns[tested.service].key] !== tested.ciphertext) {
    throw new ApiError(409, "Your key changed. Test the current key again.");
  }
  return {
    active: activeAi(row),
    keys: {
      openrouter: keyState(row, "openrouter"),
      anthropic: keyState(row, "anthropic"),
      openai: keyState(row, "openai"),
    },
  };
}

export interface SavedKey {
  userId: string;
  service: PersonalAiServiceId;
  ciphertext: string;
}

/** the key generation should use, or null for OghmaNotes AI */
export async function loadActiveKey(userId: string): Promise<SavedKey | null> {
  const row = await readRow(userId);
  const service = activeAi(row);
  const ciphertext = service === PLATFORM_AI ? null : row?.[columns[service].key];
  return service !== PLATFORM_AI && ciphertext ? { userId, service, ciphertext } : null;
}

export function readKey({ userId, service, ciphertext }: SavedKey): string {
  try {
    return decrypt(ciphertext, userId);
  } catch {
    // an unreadable key is as unusable as a rejected one
    throw new PersonalAiError(service, 401);
  }
}

/** null when the key was removed or replaced since the caller loaded it */
export async function currentKeyState({ userId, service, ciphertext }: SavedKey) {
  const names = columns[service];
  const [row] = await sql<{ flagged: boolean }[]>`
    SELECT ${sql(names.error)} IS NOT NULL AS flagged FROM app.login
    WHERE user_id = ${userId}::uuid AND ${sql(names.key)} = ${ciphertext}
  `;
  return row ?? null;
}

/** a delayed provider response must not mark a replacement key, so the ciphertext has to match */
export async function recordKeyResult({ userId, service, ciphertext }: SavedKey, failure: KeyFailureStatus | null) {
  const names = columns[service];
  await sql`
    UPDATE app.login SET ${sql(names.error)} = ${failure}::smallint
    WHERE user_id = ${userId}::uuid AND ${sql(names.key)} = ${ciphertext}
      AND ${sql(names.error)} IS DISTINCT FROM ${failure}::smallint
  `;
}

export async function saveVerifiedKey(userId: string, service: PersonalAiServiceId, key: string) {
  const names = columns[service];
  const saved = await sql`
    UPDATE app.login
    SET ${sql(names.key)} = ${encrypt(key, userId)}, ${sql(names.verifiedAt)} = NOW(),
        ${sql(names.error)} = NULL, ai_service = ${service}
    WHERE user_id = ${userId}::uuid AND is_active AND deleted_at IS NULL AND email_verified
    RETURNING user_id
  `;
  if (!saved.length) throw new ApiError(401, "Unauthorized");
}

export async function loadSavedKey(userId: string, service: PersonalAiServiceId): Promise<SavedKey> {
  const ciphertext = (await readRow(userId))?.[columns[service].key];
  if (!ciphertext) throw new ApiError(404, `Add your ${personalAiServices[service].name} key first.`);
  return { userId, service, ciphertext };
}

export async function markKeyVerified({ userId, service, ciphertext }: SavedKey) {
  const names = columns[service];
  await sql`
    UPDATE app.login SET ${sql(names.error)} = NULL, ${sql(names.verifiedAt)} = NOW()
    WHERE user_id = ${userId}::uuid AND ${sql(names.key)} = ${ciphertext}
  `;
}

export async function chooseAi(userId: string, active: ActiveAi) {
  if (active !== PLATFORM_AI) await loadSavedKey(userId, active);
  await sql`UPDATE app.login SET ai_service = ${active} WHERE user_id = ${userId}::uuid`;
}

export async function removeKey(userId: string, service: PersonalAiServiceId) {
  const names = columns[service];
  // removing the one in use goes back to OghmaNotes AI, never to another saved key
  await sql`
    UPDATE app.login
    SET ${sql(names.key)} = NULL, ${sql(names.verifiedAt)} = NULL, ${sql(names.error)} = NULL,
        ai_service = CASE WHEN COALESCE(ai_service, 'openrouter') = ${service}
          THEN ${PLATFORM_AI} ELSE ai_service END
    WHERE user_id = ${userId}::uuid
  `;
}
