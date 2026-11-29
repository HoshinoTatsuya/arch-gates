/**
 * An entry of the destructive DDL allowlist: the migration (journal tag), an operation from
 * REVIEWED_MIGRATION_OPERATIONS, the objects (`table.column`, an object name, `#N`
 * for a DO block) and the reason — why the previous version of the application survives this.
 */
export interface DestructiveMigrationAllowlistEntry {
  readonly migration: string;
  readonly operation: string;
  readonly objects: readonly string[];
  readonly reason: string;
}
