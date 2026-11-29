import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { JournaledMigration } from '../types/journaled-migration.type';
import { readMigratorFiles } from './read-migrator-files';

/**
 * The drizzle-kit 0.45 layout (`meta/_journal.json` and `NNNN_name.sql`), read by THE SAME `readMigrationFiles`
 * with which the migrator reads them: the hash, `when` and the cutting into chunks in the gates do not drift from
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
 */
export const readJournalMigrations = (
  migrationsFolder: string,
  drizzleFrom: string | undefined,
): JournaledMigration[] => {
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

  const files = readMigratorFiles(migrationsFolder, drizzleFrom);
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
};
