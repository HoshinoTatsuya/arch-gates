import type { ReviewedMigrationOperation } from './reviewed-migration-operation.type';

/** A found operation that requires a reason; `statement` is the shortened statement text for a message. */
export interface DestructiveMigrationFinding {
  readonly migration: string;
  readonly operation: ReviewedMigrationOperation;
  readonly object: string;
  readonly statement: string;
}
