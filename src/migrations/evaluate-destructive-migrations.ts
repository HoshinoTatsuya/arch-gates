import type { DestructiveMigrationsOptions } from '../types/destructive-migrations-options.type';
import type { DestructiveMigrationsReport } from '../types/destructive-migrations-report.type';
import { classifyMigrationStatement } from './classify-migration-statement';
import { evaluateMigrationGate } from './evaluate-migration-gate';
import { REVIEWED_MIGRATION_OPERATIONS } from './reviewed-migration-operations.constant';

/**
 * Destructive DDL in drizzle migrations — only with an allowlist entry:
 * the migration, the operation, the objects and a reason (expand/contract).
 *
 * Why a gate. The previous version of the application keeps running next to it until the end of the deploy, and
 * a migration must not break its queries. Comparison with a production snapshot catches
 * a changed object, but does not ask whether the running code survives it, and
 * removal of an object that is absent from the spec database it does not see at all (example:
 * a `DROP INDEX` explained in the snapshot comparison, with a green db spec of the
 * migrator).
 *
 * Statements are taken from the chunks that the migrator sends to the server
 * (readJournaledMigrations), and split by top-level `;` outside literals and
 * comments (splitSqlStatements). Tables created earlier in the same
 * migration accumulate over its statements (createdTableOf) and do not carry over to the next
 * migration.
 *
 * "Could not classify" and "could not parse the SQL" are `unclassified`, not a
 * skip, and the allowlist does not cover them: the classifier has to be taught to distinguish an unknown
 * form, otherwise an "allowed" entry would mean "not looked at".
 * A journal that was not read is a `readFailure`, not an empty list.
 */
export function evaluateDestructiveMigrations(
  options: DestructiveMigrationsOptions,
): DestructiveMigrationsReport {
  return evaluateMigrationGate(options, {
    classify: classifyMigrationStatement,
    operations: REVIEWED_MIGRATION_OPERATIONS,
    allowlistName: 'destructive DDL allowlist',
    hint: (allowlistPath) =>
      `The previous version of the application keeps running next to it until the end of the deploy: an entry in ${allowlistPath} with a reason why it survives this, or split into expand/contract`,
  }) as DestructiveMigrationsReport;
}
