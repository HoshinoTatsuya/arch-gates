import type { DestructiveMigrationFinding } from './destructive-migration-finding.type';
import type { JournaledMigration } from './journaled-migration.type';

/**
 * Итог гейта разрушающего DDL. Каждое поле — отдельное утверждение спеки
 * потомка; пороги выборки (`migrations.length`, `statementCount`,
 * `findings.length`, `allowed.length`) проект держит у себя: пустой каталог
 * миграций даёт нули, а не ошибку, и «нарушений нет» на нём неотличимо от
 * исправного дерева.
 */
export interface DestructiveMigrationsReport {
  /** Журнал или мигратор не прочитаны — текст отказа; иначе null. */
  readonly readFailure: string | null;
  readonly migrations: readonly JournaledMigration[];
  /** Сколько операторов разобрано во всех кусках всех миграций. */
  readonly statementCount: number;
  readonly findings: readonly DestructiveMigrationFinding[];
  /** Ключи записей allowlist (`миграция · операция · объект`), по одному на объект. */
  readonly allowed: readonly string[];
  /** Оператор, который не разобран или не классифицирован. allowlist его не покрывает. */
  readonly unclassified: readonly string[];
  /** Находки без записи в allowlist — с подсказкой, что делать. */
  readonly missing: readonly string[];
  /** Записи allowlist, которым не соответствует ни одна находка. */
  readonly stale: readonly string[];
  /** Ключи, записанные в allowlist больше одного раза. */
  readonly repeated: readonly string[];
  /** Записи не той формы: миграции нет в журнале, операция не известна, объектов нет, причина короче порога. */
  readonly invalid: readonly string[];
}
