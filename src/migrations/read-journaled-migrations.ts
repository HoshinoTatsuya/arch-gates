import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

import type { JournaledMigration } from '../types/journaled-migration.type';

/** То, что `readMigrationFiles` drizzle-orm отдаёт на миграцию (поля, которые читает гейт). */
interface MigratorFile {
  readonly sql: readonly string[];
  readonly hash: string;
  readonly folderMillis: number;
}

/**
 * `readMigrationFiles` того drizzle-orm, который разрешается от `from`: по
 * умолчанию — от каталога миграций, то есть ТОТ ЖЕ модуль, которым миграции
 * читает мигратор проекта. Своей копии drizzle-orm у библиотеки нет: вторая
 * версия резала бы куски по своим правилам. Загрузка ленивая: проект без
 * drizzle импортирует библиотеку и не падает на этом.
 */
const loadReadMigrationFiles = (from: string): ((config: { migrationsFolder: string }) => unknown) => {
  const requireFrom = createRequire(join(resolve(from), 'package.json'));
  const migrator: unknown = requireFrom('drizzle-orm/migrator');
  const read =
    typeof migrator === 'object' && migrator !== null && 'readMigrationFiles' in migrator
      ? migrator.readMigrationFiles
      : undefined;
  if (typeof read !== 'function') {
    throw new Error(`drizzle-orm/migrator от ${from}: нет функции readMigrationFiles`);
  }
  return read as (config: { migrationsFolder: string }) => unknown;
};

const isMigratorFile = (file: unknown): file is MigratorFile =>
  typeof file === 'object' &&
  file !== null &&
  'sql' in file &&
  Array.isArray(file.sql) &&
  file.sql.every((chunk: unknown) => typeof chunk === 'string') &&
  'hash' in file &&
  typeof file.hash === 'string' &&
  'folderMillis' in file &&
  typeof file.folderMillis === 'number';

/**
 * Миграции в порядке журнала — прочитанные ТЕМ ЖЕ `readMigrationFiles`, которым
 * их читает мигратор: хеш, `when` и нарезка на куски у гейтов не расходятся с
 * тем, что уедет в базу.
 *
 * Тег `readMigrationFiles` не отдаёт, поэтому журнал читается ещё раз ради тегов.
 * Журнал, форму которого разбор не знает, — отказ, а не пустой список: «миграций
 * нет» и «журнал не разобран» гейтам надо различать.
 *
 * Тег приписывается миграции по позиции, и позиция СВЕРЯЕТСЯ: `when` записи
 * журнала обязан совпасть с `folderMillis` миграции под тем же номером. Иной
 * drizzle-orm, читающий журнал не по порядку записей (сортировка, пропуск),
 * дал бы теги чужим SQL — и запись allowlist разрешала бы не ту миграцию.
 * Расхождение — отказ.
 *
 * `drizzleFrom` — каталог, от которого разрешается drizzle-orm (по умолчанию —
 * каталог миграций; иной нужен, если миграции лежат вне пакета с drizzle).
 */
export function readJournaledMigrations(
  migrationsFolder: string,
  options: { readonly drizzleFrom?: string } = {},
): JournaledMigration[] {
  const journal: unknown = JSON.parse(readFileSync(join(migrationsFolder, 'meta', '_journal.json'), 'utf8'));
  const entries =
    typeof journal === 'object' && journal !== null && 'entries' in journal ? journal.entries : null;

  if (!Array.isArray(entries)) {
    throw new Error('meta/_journal.json: нет массива entries');
  }

  const journaled = entries.map((entry: unknown, index) => {
    if (typeof entry !== 'object' || entry === null || !('tag' in entry) || typeof entry.tag !== 'string') {
      throw new Error(`meta/_journal.json: запись ${index} без строкового tag`);
    }
    if (!('when' in entry) || typeof entry.when !== 'number') {
      throw new Error(`meta/_journal.json: запись ${index} без числового when`);
    }
    return { tag: entry.tag, when: entry.when };
  });

  const files: unknown = loadReadMigrationFiles(options.drizzleFrom ?? migrationsFolder)({
    migrationsFolder,
  });

  if (!Array.isArray(files) || !files.every(isMigratorFile)) {
    throw new Error('readMigrationFiles вернул миграции незнакомой формы');
  }
  if (files.length !== journaled.length) {
    throw new Error(`журнал: ${journaled.length} записей, мигратор прочитал ${files.length} миграций`);
  }
  for (const [index, file] of files.entries()) {
    const entry = journaled[index];
    if (entry?.when !== file.folderMillis) {
      throw new Error(
        `журнал и мигратор разошлись на позиции ${index}: запись ${entry?.tag} (when ${entry?.when}), миграция мигратора с folderMillis ${file.folderMillis}`,
      );
    }
  }

  return files.map((file, index) => ({
    tag: journaled[index]?.tag ?? '',
    chunks: file.sql,
    sha256: file.hash,
    when: file.folderMillis,
  }));
}
