/**
 * Запись allowlist разрушающего DDL: миграция (тег журнала), операция из
 * REVIEWED_MIGRATION_OPERATIONS, объекты (`таблица.колонка`, имя объекта, `#N`
 * для DO-блока) и причина — почему прежняя версия приложения это переживёт.
 */
export interface DestructiveMigrationAllowlistEntry {
  readonly migration: string;
  readonly operation: string;
  readonly objects: readonly string[];
  readonly reason: string;
}
