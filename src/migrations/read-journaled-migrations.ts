import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

import type { JournaledMigration } from '../types/journaled-migration.type';

/** What drizzle-orm's `readMigrationFiles` returns per migration (the fields the gate reads). */
interface MigratorFile {
  readonly sql: readonly string[];
  readonly hash: string;
  readonly folderMillis: number;
}

/**
 * `readMigrationFiles` of the drizzle-orm that resolves from `from`: by
 * default from the migrations directory, that is THE SAME module with which the project's
 * migrator reads migrations. The library has no copy of drizzle-orm of its own: a second
 * version would cut chunks by its own rules. Loading is lazy: a project without
 * drizzle imports the library and does not fail on it.
 */
const loadReadMigrationFiles = (from: string): ((config: { migrationsFolder: string }) => unknown) => {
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
 * Migrations in journal order — read by THE SAME `readMigrationFiles` with which
 * the migrator reads them: the hash, `when` and the cutting into chunks in the gates do not drift from
 * what goes to the database.
 *
 * `readMigrationFiles` does not return the tag, so the journal is read once more for the tags.
 * A journal whose shape the parser does not know is a refusal, not an empty list: "no
 * migrations" and "journal not parsed" have to be distinguished by the gates.
 *
 * The tag is attributed to a migration by position, and the position IS CHECKED: the `when` of a journal
 * entry must equal the `folderMillis` of the migration under the same number. A different
 * drizzle-orm that reads the journal out of entry order (sorting, skipping)
 * would give tags to other SQL — and an allowlist entry would allow the wrong migration.
 * A mismatch is a refusal.
 *
 * `drizzleFrom` is the directory from which drizzle-orm is resolved (by default the
 * migrations directory; another one is needed if the migrations lie outside the package with drizzle).
 */
export function readJournaledMigrations(
  migrationsFolder: string,
  options: { readonly drizzleFrom?: string } = {},
): JournaledMigration[] {
  const journal: unknown = JSON.parse(readFileSync(join(migrationsFolder, 'meta', '_journal.json'), 'utf8'));
  const entries =
    typeof journal === 'object' && journal !== null && 'entries' in journal ? journal.entries : null;

  if (!Array.isArray(entries)) {
    throw new Error('meta/_journal.json: no entries array');
  }

  const journaled = entries.map((entry: unknown, index) => {
    if (typeof entry !== 'object' || entry === null || !('tag' in entry) || typeof entry.tag !== 'string') {
      throw new Error(`meta/_journal.json: entry ${index} without a string tag`);
    }
    if (!('when' in entry) || typeof entry.when !== 'number') {
      throw new Error(`meta/_journal.json: entry ${index} without a numeric when`);
    }
    return { tag: entry.tag, when: entry.when };
  });

  const files: unknown = loadReadMigrationFiles(options.drizzleFrom ?? migrationsFolder)({
    migrationsFolder,
  });

  if (!Array.isArray(files) || !files.every(isMigratorFile)) {
    throw new Error('readMigrationFiles returned migrations of an unknown shape');
  }
  if (files.length !== journaled.length) {
    throw new Error(`journal: ${journaled.length} entries, the migrator read ${files.length} migrations`);
  }
  for (const [index, file] of files.entries()) {
    const entry = journaled[index];
    if (entry?.when !== file.folderMillis) {
      throw new Error(
        `journal and migrator diverged at position ${index}: entry ${entry?.tag} (when ${entry?.when}), migrator migration with folderMillis ${file.folderMillis}`,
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
