import { isMigratorFile } from './is-migrator-file';
import type { MigratorFile } from './migrator-file.type';
import { readMigrationFilesFrom } from './read-migration-files-from';

/**
 * The migrations as the project's drizzle migrator reads them (`readMigrationFiles` resolved from `drizzleFrom`,
 * by default from the migrations directory). An answer of an unknown shape is a refusal, not an empty list.
 */
export const readMigratorFiles = (
  migrationsFolder: string,
  drizzleFrom: string | undefined,
): MigratorFile[] => {
  const files: unknown = readMigrationFilesFrom(drizzleFrom ?? migrationsFolder, migrationsFolder);
  if (!Array.isArray(files) || !files.every(isMigratorFile)) {
    throw new Error('readMigrationFiles returned migrations of an unknown shape');
  }
  return files;
};
