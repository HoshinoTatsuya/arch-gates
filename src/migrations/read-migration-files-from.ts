import { loadReadMigrationFiles } from './load-read-migration-files';
import { readMigrationFilesInChild } from './read-migration-files-in-child';

/** Jest's refusal to `require` an ES module (drizzle-orm 1.0) without `--experimental-vm-modules`. */
const isRequireEsmRefusal = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === 'ERR_REQUIRE_ESM';

/**
 * The answer of `readMigrationFiles` of the project's drizzle-orm (resolved from `from`). In this process, as
 * before, so everything the project's migrator throws reaches the report as it was thrown; only when the module
 * cannot be required here — drizzle-orm 1.0 is ESM-only and Jest refuses require(esm) without vm modules — the
 * same call runs in a child Node process (readMigrationFilesInChild), where Node 24 loads it natively.
 */
export const readMigrationFilesFrom = (from: string, migrationsFolder: string): unknown => {
  let read: (config: { migrationsFolder: string }) => unknown;
  try {
    read = loadReadMigrationFiles(from);
  } catch (error) {
    if (isRequireEsmRefusal(error)) {
      return readMigrationFilesInChild(from, migrationsFolder);
    }
    throw error;
  }
  return read({ migrationsFolder });
};
