import { deepFreeze } from '../deep-freeze';

/**
 * Parameters that a migration may set with `SET LOCAL` for the duration of the migrator
 * transaction: only build resources (sort memory, workers). A closed
 * list, not "any parameter": `SET LOCAL session_replication_role = replica`
 * of the same form disables foreign keys and triggers until the end of the transaction, and
 * `search_path` changes which objects the other statements refer to.
 */
export const MIGRATION_TRANSACTION_SETTINGS = [
  'maintenance_work_mem',
  'max_parallel_maintenance_workers',
  'work_mem',
] as const;

deepFreeze(MIGRATION_TRANSACTION_SETTINGS);
