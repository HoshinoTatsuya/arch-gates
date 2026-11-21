import { deepFreeze } from '../deep-freeze';

/**
 * Параметры, которые миграция вправе задать `SET LOCAL` на время транзакции
 * мигратора: только ресурсы построения (память сортировки, воркеры). Закрытый
 * список, а не «любой параметр»: `SET LOCAL session_replication_role = replica`
 * той же формы отключает внешние ключи и триггеры до конца транзакции, а
 * `search_path` меняет, к каким объектам обращаются остальные операторы.
 */
export const MIGRATION_TRANSACTION_SETTINGS = [
  'maintenance_work_mem',
  'max_parallel_maintenance_workers',
  'work_mem',
] as const;

deepFreeze(MIGRATION_TRANSACTION_SETTINGS);
