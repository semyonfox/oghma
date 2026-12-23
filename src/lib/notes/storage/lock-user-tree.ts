import type postgres from "postgres";

/**
 * The lock every writer of a user's note tree takes first, held until the
 * transaction ends. Take it before any row locks, so tree moves, trash,
 * imports and study map changes always queue in the same order.
 */
export async function lockUserTree(
  tx: postgres.TransactionSql,
  userId: string,
): Promise<void> {
  await tx`SELECT pg_advisory_xact_lock(hashtextextended(${userId}::text, 0))`;
}
