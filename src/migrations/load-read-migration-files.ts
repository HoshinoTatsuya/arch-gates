import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

/**
 * `readMigrationFiles` of the drizzle-orm that resolves from `from`: by
 * default from the migrations directory, that is THE SAME module with which the project's
 * migrator reads migrations. The library has no copy of drizzle-orm of its own: a second
 * version would cut chunks by its own rules. Loading is lazy: a project without
 * drizzle imports the library and does not fail on it.
 */
export const loadReadMigrationFiles = (from: string): ((config: { migrationsFolder: string }) => unknown) => {
  const requireFrom = createRequire(join(resolve(from), 'package.json'));
  const migrator: unknown = requireFrom('drizzle-orm/migrator');
  const read =
    typeof migrator === 'object' && migrator !== null && 'readMigrationFiles' in migrator
      ? migrator.readMigrationFiles
      : undefined;
  if (typeof read !== 'function') {
    throw new Error(`drizzle-orm/migrator from ${from}: no readMigrationFiles function`);
  }
  return read as (config: { migrationsFolder: string }) => unknown;
};
