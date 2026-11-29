/** Input of evaluateDestructiveMigrations. */
export interface DestructiveMigrationsOptions {
  /** Absolute path of the drizzle migrations directory (with `meta/_journal.json`). */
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
