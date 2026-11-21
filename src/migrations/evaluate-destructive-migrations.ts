import type { DestructiveMigrationsOptions } from '../types/destructive-migrations-options.type';
import type { DestructiveMigrationsReport } from '../types/destructive-migrations-report.type';
import { classifyMigrationStatement } from './classify-migration-statement';
import { evaluateMigrationGate } from './evaluate-migration-gate';
import { REVIEWED_MIGRATION_OPERATIONS } from './reviewed-migration-operations.constant';

/**
 * Разрушающий DDL в миграциях drizzle — только с записью в allowlist:
 * миграция, операция, объекты и причина (expand/contract).
 *
 * Почему гейт. Прежняя версия приложения работает рядом до конца деплоя, и
 * миграция не должна ломать её запросы. Сверка со снимком прода ловит
 * изменённый объект, но не спрашивает, переживёт ли его работающий код, а
 * удаление объекта, которого нет в базе спек, не видит вовсе (пример:
 * `DROP INDEX`, объяснённый в сверке со снимком, при зелёной db-спеке
 * мигратора).
 *
 * Операторы берутся из кусков, которые мигратор отдаёт серверу
 * (readJournaledMigrations), и делятся по `;` верхнего уровня без литералов и
 * комментариев (splitSqlStatements). Таблицы, созданные раньше в той же
 * миграции, копятся по её операторам (createdTableOf) и в следующую миграцию не
 * переходят.
 *
 * «Не смог классифицировать» и «не смог разобрать SQL» — `unclassified`, а не
 * пропуск, и allowlist их не покрывает: незнакомую форму надо научить
 * классификатор различать, иначе запись «разрешено» означала бы «не смотрели».
 * Журнал, который не прочитан, — `readFailure`, а не пустой список.
 */
export function evaluateDestructiveMigrations(
  options: DestructiveMigrationsOptions,
): DestructiveMigrationsReport {
  return evaluateMigrationGate(options, {
    classify: classifyMigrationStatement,
    operations: REVIEWED_MIGRATION_OPERATIONS,
    allowlistName: 'allowlist разрушающего DDL',
    hint: (allowlistPath) =>
      `Прежняя версия приложения работает рядом до конца деплоя: запись в ${allowlistPath} с причиной, почему она это переживёт, либо разбить на expand/contract`,
  }) as DestructiveMigrationsReport;
}
