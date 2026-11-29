/** Input of evaluateDestructiveMigrations. */
export interface DestructiveMigrationsOptions {
  /**
   * Absolute path of the drizzle migrations directory: drizzle-kit 0.45 (`meta/_journal.json`) or 1.0
   * (`<14-digit timestamp>_<name>/migration.sql` folders).
   */
  readonly migrationsFolder: string;
  /**
   * The allowlist content (an array of DestructiveMigrationAllowlistEntry). The type is
   * `unknown`: the project's JSON is checked right here, an entry of the wrong shape is a violation
   * in `invalid`, not a crash and not a skip.
   */
  readonly allowlist: unknown;
  /** The allowlist path for the message about a missing entry (text only). */
  readonly allowlistPath?: string;
  /** Lower bound of the reason length. DESTRUCTIVE_MIGRATION_DEFAULTS.minReasonLength by default. */
  readonly minReasonLength?: number;
  /** The directory from which drizzle-orm is resolved (the migrations directory by default). */
  readonly drizzleFrom?: string;
}
