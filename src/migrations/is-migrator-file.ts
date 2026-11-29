import type { MigratorFile } from './migrator-file.type';

/** The shape check of one entry of the `readMigrationFiles` answer. */
export const isMigratorFile = (file: unknown): file is MigratorFile =>
  typeof file === 'object' &&
  file !== null &&
  'sql' in file &&
  Array.isArray(file.sql) &&
  file.sql.every((chunk: unknown) => typeof chunk === 'string') &&
  'hash' in file &&
  typeof file.hash === 'string' &&
  'folderMillis' in file &&
  typeof file.folderMillis === 'number';
