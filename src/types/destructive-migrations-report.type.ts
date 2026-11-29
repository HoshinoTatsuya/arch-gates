import type { DestructiveMigrationFinding } from './destructive-migration-finding.type';
import type { JournaledMigration } from './journaled-migration.type';

/**
 * The result of the destructive DDL gate. Each field is a separate assertion of the
 * consumer's spec; the sample floors (`migrations.length`, `statementCount`,
 * `findings.length`, `allowed.length`) are kept by the project: an empty migrations
 * directory gives zeros, not an error, and "no violations" on it is indistinguishable from
 * a correct tree.
 */
export interface DestructiveMigrationsReport {
  /** The journal or the migrator was not read — the refusal text; otherwise null. */
  readonly readFailure: string | null;
  readonly migrations: readonly JournaledMigration[];
  /** How many statements were parsed in all chunks of all migrations. */
  readonly statementCount: number;
  readonly findings: readonly DestructiveMigrationFinding[];
  /** Keys of the allowlist entries (`migration · operation · object`), one per object. */
  readonly allowed: readonly string[];
  /** A statement that was not parsed or not classified. The allowlist does not cover it. */
  readonly unclassified: readonly string[];
  /** Findings without an allowlist entry — with a hint on what to do. */
  readonly missing: readonly string[];
  /** Allowlist entries that no finding matches. */
  readonly stale: readonly string[];
  /** Keys written in the allowlist more than once. */
  readonly repeated: readonly string[];
  /** Entries of the wrong shape: the migration is not in the journal, the operation is not known, no objects, a reason shorter than the threshold. */
  readonly invalid: readonly string[];
}
