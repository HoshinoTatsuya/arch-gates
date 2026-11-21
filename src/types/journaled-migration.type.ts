/**
 * Миграция так, как её видит мигратор Drizzle: тег из журнала, куски SQL между
 * `--> statement-breakpoint`, sha256 файла (то, что мигратор пишет в
 * `__drizzle_migrations.hash`) и `when` журнала (то, с чем он сравнивает
 * `created_at` последней применённой записи).
 */
export interface JournaledMigration {
  readonly tag: string;
  readonly chunks: readonly string[];
  readonly sha256: string;
  readonly when: number;
}
