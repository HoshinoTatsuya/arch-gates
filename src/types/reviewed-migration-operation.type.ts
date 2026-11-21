import type { REVIEWED_MIGRATION_OPERATIONS } from '../migrations/reviewed-migration-operations.constant';

/** Операция миграции, требующая записи в allowlist с причиной. */
export type ReviewedMigrationOperation = (typeof REVIEWED_MIGRATION_OPERATIONS)[number];
