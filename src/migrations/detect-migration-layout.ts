import { accessSync, constants, readdirSync, type Stats, statSync } from 'node:fs';
import { join } from 'node:path';

import { failureText } from '../errors/failure-text';
import { IGNORED_MIGRATION_ENTRIES } from './ignored-migration-entries.constant';
import { MIGRATION_FOLDER_NAME_PATTERN } from './migration-folder-name-pattern.constant';
import type { MigrationLayout } from './migration-layout.type';

/**
 * Which drizzle-kit wrote the migrations directory, decided by what is on disk and FAILING CLOSED:
 *
 * - `meta/_journal.json` → the 0.45 layout. A migration folder of the 1.0 layout next to it is a refusal: the two
 *   migrators read different files (the 1.0 migrator refuses the journal outright, the 0.45 one never sees the
 *   folders), so a gate that read one of them would vouch for migrations that are not the ones applied.
 * - no journal → the 1.0 layout: EVERY entry must be a `<14-digit timestamp>_<name>` folder with a readable
 *   `migration.sql`. The 1.0 migrator itself skips a stray file or a folder without `migration.sql` without a
 *   word (a `.sql` file, a 0.45 file whose journal was lost, a leftover `meta/`), so such an entry is a migration
 *   the author thinks is applied and the database never gets; a folder with another name it applies with a
 *   meaningless date and order. Each one is reported.
 * - neither journal nor migration folders, or a directory that cannot be read → a refusal, not "no migrations".
 */
export const detectMigrationLayout = (migrationsFolder: string): MigrationLayout => {
  let names: string[];
  try {
    names = readdirSync(migrationsFolder);
  } catch (error) {
    throw new Error(`migrations directory ${migrationsFolder} not read: ${failureText(error)}`);
  }
  const statOf = (path: string): Stats | null => {
    try {
      return statSync(path);
    } catch (error) {
      // Absent: no such entry, or a path through a file (`0000_x.sql/migration.sql`).
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        (error.code === 'ENOENT' || error.code === 'ENOTDIR')
      ) {
        return null;
      }
      throw new Error(`${path} not read: ${failureText(error)}`);
    }
  };
  const journal = statOf(join(migrationsFolder, 'meta', '_journal.json'));
  const candidates = names
    .filter((name) => !IGNORED_MIGRATION_ENTRIES.has(name))
    .sort((a, b) => a.localeCompare(b));

  if (journal !== null) {
    const folders = candidates.filter(
      (name) =>
        MIGRATION_FOLDER_NAME_PATTERN.test(name) ||
        statOf(join(migrationsFolder, name, 'migration.sql')) !== null,
    );
    if (folders.length > 0) {
      throw new Error(
        `both migration layouts in one directory: meta/_journal.json (drizzle-kit 0.45) and migration folders (drizzle-kit 1.0): ${folders.join(', ')}`,
      );
    }
    return { kind: 'journal' };
  }

  const problems: string[] = [];
  for (const name of candidates) {
    const entry = statOf(join(migrationsFolder, name));
    if (entry === null || !entry.isDirectory()) {
      problems.push(
        `${name}: not a migration folder of the drizzle-kit 1.0 layout (<14-digit timestamp>_<name>/migration.sql); the migrator skips it silently`,
      );
      continue;
    }
    const sqlPath = join(migrationsFolder, name, 'migration.sql');
    const sql = statOf(sqlPath);
    if (sql === null || !sql.isFile()) {
      problems.push(
        `${name}/migration.sql: ${sql === null ? 'missing; the migrator skips the folder silently' : 'not a file; the migrator cannot read it'}`,
      );
      continue;
    }
    if (!MIGRATION_FOLDER_NAME_PATTERN.test(name)) {
      problems.push(
        `${name}: the folder name is not <14-digit timestamp>_<name>; the migrator orders and dates migrations by that prefix`,
      );
      continue;
    }
    try {
      accessSync(sqlPath, constants.R_OK);
    } catch (error) {
      problems.push(`${name}/migration.sql: not readable (${failureText(error)})`);
    }
  }
  if (problems.length > 0) {
    throw new Error(
      `migrations directory ${migrationsFolder} has no meta/_journal.json, so it is read as the drizzle-kit 1.0 layout: ${problems.join('; ')}`,
    );
  }
  if (candidates.length === 0) {
    throw new Error(
      `migrations directory ${migrationsFolder}: neither meta/_journal.json (drizzle-kit 0.45) nor migration folders (drizzle-kit 1.0)`,
    );
  }
  return { kind: 'folders', folders: candidates };
};
