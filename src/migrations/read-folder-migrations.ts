import { failureText } from '../errors/failure-text';
import type { JournaledMigration } from '../types/journaled-migration.type';
import type { MigratorFile } from './migrator-file.type';
import { readMigratorFiles } from './read-migrator-files';

/**
 * The drizzle-kit 1.0 layout (one `<14-digit timestamp>_<name>/migration.sql` per migration), read by THE SAME
 * `readMigrationFiles` with which the project's migrator reads it; the tag is the folder name, which is also what
 * the 1.0 migrator records as applied.
 *
 * `folders` are the folders found on disk (detectMigrationLayout), in the order the 1.0 migrator sorts them. The
 * migrator must return exactly them, position by position, by name: a migrator that skipped a folder, read it
 * under another name or returned no names (drizzle-orm 0.45, which reads only the journal) is a refusal, so a tag
 * in an allowlist never lands on other SQL.
 */
export const readFolderMigrations = (
  migrationsFolder: string,
  folders: readonly string[],
  drizzleFrom: string | undefined,
): JournaledMigration[] => {
  let files: MigratorFile[];
  try {
    files = readMigratorFiles(migrationsFolder, drizzleFrom);
  } catch (error) {
    throw new Error(
      `the drizzle-kit 1.0 layout (one folder per migration) was not read by the drizzle-orm migrator: ${failureText(error)} (the layout needs drizzle-orm 1.0 next to the migrations or in drizzleFrom)`,
    );
  }
  if (files.length !== folders.length) {
    throw new Error(`${folders.length} migration folders, the migrator read ${files.length} migrations`);
  }
  for (const [index, file] of files.entries()) {
    if (file.name !== folders[index]) {
      throw new Error(
        `migration folders and migrator diverged at position ${index}: folder ${folders[index]}, migrator migration ${typeof file.name === 'string' ? file.name : 'without a name'}`,
      );
    }
  }
  return files.map((file, index) => ({
    tag: folders[index] ?? '',
    chunks: file.sql,
    sha256: file.hash,
    when: file.folderMillis,
  }));
};
