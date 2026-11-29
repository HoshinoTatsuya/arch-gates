/**
 * A migration as the Drizzle migrator sees it: the tag (from the journal in the drizzle-kit 0.45 layout, the
 * folder name in the 1.0 layout), the SQL chunks between `--> statement-breakpoint`, the file sha256 (what the
 * migrator writes into `__drizzle_migrations.hash`) and `when` (the journal `when` in 0.45, which the migrator
 * compares the `created_at` of the last applied entry with; the folder timestamp in 1.0).
 */
export interface JournaledMigration {
  readonly tag: string;
  readonly chunks: readonly string[];
  readonly sha256: string;
  readonly when: number;
}
