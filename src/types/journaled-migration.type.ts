/**
 * A migration as the Drizzle migrator sees it: the tag from the journal, the SQL chunks between
 * `--> statement-breakpoint`, the file sha256 (what the migrator writes into
 * `__drizzle_migrations.hash`) and the journal `when` (what it compares the
 * `created_at` of the last applied entry with).
 */
export interface JournaledMigration {
  readonly tag: string;
  readonly chunks: readonly string[];
  readonly sha256: string;
  readonly when: number;
}
