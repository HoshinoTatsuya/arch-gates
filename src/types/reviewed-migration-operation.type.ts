import type { REVIEWED_MIGRATION_OPERATIONS } from '../migrations/reviewed-migration-operations.constant';

/** A migration operation that requires an allowlist entry with a reason. */
export type ReviewedMigrationOperation = (typeof REVIEWED_MIGRATION_OPERATIONS)[number];
