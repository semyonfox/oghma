import { createHash } from "node:crypto";
import { readdirSync, type PathLike } from "node:fs";

const migrationPattern = /^(\d+)_.*\.sql$/;

// 001-017 predate app.schema_migrations. Adoption records them without running
// them, so a fresh database must come from the baseline snapshot instead.
const legacyMaxVersion = 17;

export interface AppliedMigration {
  name: string;
  version: string;
  // null for rows recorded before the runner stored checksums
  checksum?: string | null;
}

export function migrationId(filename: string): string {
  return filename.replace(/\.sql$/, "");
}

export function migrationVersion(filename: string): string | undefined {
  return filename.match(migrationPattern)?.[1];
}

export function isLegacyMigration(filename: string): boolean {
  return Number(migrationVersion(filename)) <= legacyMaxVersion;
}

export function migrationChecksum(contents: string): string {
  return createHash("sha256").update(contents).digest("hex");
}

export function sortMigrationFiles(files: readonly string[]): string[] {
  return [...files].sort((left, right) => {
    const versionDelta = Number(migrationVersion(left)) - Number(migrationVersion(right));
    return versionDelta || left.localeCompare(right);
  });
}

export function assertUniqueMigrationVersions(files: readonly string[]): void {
  const versions = new Map<string, string>();
  for (const filename of files) {
    const version = migrationVersion(filename);
    if (!version) throw new Error(`Invalid migration filename: ${filename}`);
    const existing = versions.get(version);
    if (existing) {
      throw new Error(
        `Duplicate migration version ${version}: ${existing} and ${filename}. ` +
          "Rename one migration with the next unused version.",
      );
    }
    versions.set(version, filename);
  }
}

export function findAppliedMigration(
  filename: string,
  applied: readonly AppliedMigration[],
): AppliedMigration | undefined {
  const identity = migrationId(filename);
  const legacyVersion = migrationVersion(filename);

  return applied.find(
    (migration) =>
      migration.name === filename ||
      migration.version === identity ||
      // Pre-repair runners stored only the numeric prefix. The catalog rejects
      // duplicate prefixes, so this compatibility path is unambiguous.
      migration.version === legacyVersion,
  );
}

export function isMigrationApplied(
  filename: string,
  applied: readonly AppliedMigration[],
): boolean {
  return findAppliedMigration(filename, applied) !== undefined;
}

/**
 * Applied migrations whose checked-in SQL no longer matches what was recorded.
 * Editing an applied file never reaches databases that already ran it, so the
 * change has to ship as a new migration instead.
 */
export function findChangedMigrations(
  files: ReadonlyArray<{ name: string; checksum: string }>,
  applied: readonly AppliedMigration[],
): string[] {
  return files
    .filter((file) => {
      const recorded = findAppliedMigration(file.name, applied)?.checksum;
      return typeof recorded === "string" && recorded !== file.checksum;
    })
    .map((file) => file.name);
}

export function readMigrationFiles(migrationsDir: PathLike): string[] {
  const files = sortMigrationFiles(
    readdirSync(migrationsDir).filter((filename) => filename.endsWith(".sql")),
  );
  assertUniqueMigrationVersions(files);
  return files;
}

// a rollback redeploys the previous image against the migrated schema, so a migration
// must not break the release before it. drops, renames and tightened columns belong
// in a later release than the code that stops using them
// ALTER TABLE subcommands. COLUMN is optional in postgres, so `DROP legacy` and
// `ALTER legacy TYPE` count too, while constraint, default and identity drops do not
const alterTableBreakingPatterns: ReadonlyArray<[string, RegExp]> = [
  ["drops a column", /\bdrop\s+(?:column\b|(?!constraint\b|default\b|not\s+null\b|expression\b|identity\b)[a-z_"])/i],
  ["renames a table or column", /\brename\b/i],
  ["changes a column type", /\balter\s+(?:column\s+)?\S+\s+(?:set\s+data\s+)?type\b/i],
  ["adds a not-null constraint", /\bset\s+not\s+null\b/i],
];

// an added NOT NULL column without a default rejects the previous release's inserts.
// literals and parenthesised expressions go first so a CHECK or type modifier can't fake a DEFAULT
function addsRequiredColumn(statement: string): boolean {
  let flat = statement.replace(/'(?:[^']|'')*'/g, "''");
  while (/\([^()]*\)/.test(flat)) flat = flat.replace(/\([^()]*\)/g, " ");
  return flat
    .split(",")
    .some((clause) => /\badd\s+(?:column\s+)?/i.test(clause) && !/\badd\s+(?:constraint|primary|unique|foreign|check)\b/i.test(clause)
      && /\bnot\s+null\b/i.test(clause) && !/\b(?:default|generated)\b/i.test(clause));
}

// the last migration released before this guard; earlier history is not rechecked
export const rollbackGuardBaseline = 82;

/** reasons a migration would break the previous release, unless it says why it is safe */
export function rollbackBreakingChanges(contents: string): string[] {
  if (/^--\s*rollback-safe:\s*\S/im.test(contents)) return [];
  const reasons = new Set<string>();
  // DO blocks and EXECUTE strings are scanned like any other SQL, since dynamic DDL breaks rollback too
  const sql = contents.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--.*$/gm, "");
  for (const statement of sql.split(";")) {
    if (/\bdrop\s+table\b/i.test(statement)) reasons.add("drops a table");
    const alter = statement.search(/\balter\s+table\b/i);
    if (alter < 0) continue;
    const command = statement.slice(alter);
    for (const [reason, pattern] of alterTableBreakingPatterns) if (pattern.test(command)) reasons.add(reason);
    if (addsRequiredColumn(command)) reasons.add("adds a required column without a default");
  }
  return [...reasons];
}

// updated_at on app.notes is the editor's save fence, so a backfill must turn its trigger
// off as 085 and 092 do, or every open editor sees a conflict
export const noteSaveFenceBaseline = 84;

export function movesNoteSaveFence(contents: string): boolean {
  if (/^--\s*save-fence-safe:\s*\S/im.test(contents)) return false;
  const sql = contents.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--.*$/gm, "");
  return /\bupdate\s+app\.notes\b/i.test(sql) && !/\bdisable\s+trigger\s+update_notes_updated_at_trigger\b/i.test(sql);
}
