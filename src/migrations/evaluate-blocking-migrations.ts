import type { DestructiveMigrationsOptions } from '../types/destructive-migrations-options.type';
import { BLOCKING_MIGRATION_OPERATIONS } from './blocking-migration-operations.constant';
import { classifyBlockingStatement } from './classify-blocking-statement';
import { evaluateMigrationGate } from './evaluate-migration-gate';

/**
 * Blocking DDL in drizzle migrations — only with an allowlist entry and a
 * reason (`[{migration, operation, objects, reason}]`, operations are
 * BLOCKING_MIGRATION_OPERATIONS). The destructive DDL gate answers for
 * compatibility with the previous version of the application and does not check locks:
 * `CREATE INDEX` without CONCURRENTLY, a volatile DEFAULT and `GENERATED … STORED`
 * are additive there — and stop writes to the table for the whole build or
 * rewrite (audit probe 15.11.2026). The entry's reason is why the lock is
 * safe (the table is small: a row count measurement; a maintenance window).
 *
 * The report has the same shape as that of `evaluateDestructiveMigrations`; `unclassified`
 * here is only SQL that was not parsed (completeness of forms is held by the destructive
 * DDL gate).
 */
export function evaluateBlockingMigrations(
  options: DestructiveMigrationsOptions,
): ReturnType<typeof evaluateMigrationGate> {
  const proofs = { checks: new Map<string, string>(), notNull: new Set<string>() };
  return evaluateMigrationGate(options, {
    classify: (masked, createdTables) => ({
      kind: 'classified',
      findings: classifyBlockingStatement(masked, createdTables, proofs),
    }),
    operations: BLOCKING_MIGRATION_OPERATIONS,
    allowlistName: 'blocking DDL allowlist',
    hint: (allowlistPath) =>
      `The statement holds a table lock for its whole run: CONCURRENTLY, NOT VALID + VALIDATE, a column without DEFAULT with a backfill in batches — or an entry in ${allowlistPath} with a reason (table size measurement, maintenance window)`,
  });
}
