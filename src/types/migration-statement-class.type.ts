import type { ReviewedMigrationOperation } from './reviewed-migration-operation.type';

/**
 * The result of classifying a migration statement.
 *
 * `classified` with empty `findings` is an additive statement (CREATE, COMMENT,
 * ADD CONSTRAINT on a table of the same migration…). Non-empty `findings` are operations
 * that require a reason, each with its object (`table.column`,
 * `table.constraint`, an object name; for DO the object is empty — the block number in the migration
 * is set by the gate).
 *
 * `unclassified` is a form the classifier does not know. It is NOT "safe":
 * the gate considers such a statement a violation, and the way out is to teach the classifier.
 */
export type MigrationStatementClass =
  | {
      readonly kind: 'classified';
      readonly findings: ReadonlyArray<{
        readonly operation: ReviewedMigrationOperation;
        readonly object: string;
      }>;
    }
  | { readonly kind: 'unclassified'; readonly reason: string };
