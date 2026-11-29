import type { JournaledMigration } from '../types/journaled-migration.type';
import { detectMigrationLayout } from './detect-migration-layout';
import { readFolderMigrations } from './read-folder-migrations';
import { readJournalMigrations } from './read-journal-migrations';

/**
 * Migrations in the order the drizzle migrator applies them, in either layout of drizzle-kit:
 * 0.45 (`meta/_journal.json` and `NNNN_name.sql`, the tag from the journal) or 1.0 (one
 * `<14-digit timestamp>_<name>/migration.sql` per migration, the tag is the folder name). The layout is decided by
 * what is on disk (detectMigrationLayout): both layouts in one directory, an entry the 1.0 migrator would skip
 * silently, or a directory that cannot be read is a refusal, never an empty or shorter list.
 *
 * Both are read by THE SAME `readMigrationFiles` with which the project's migrator reads them (the hash, `when`
 * and the cutting into chunks do not drift from what goes to the database), and the tags are checked against its
 * answer position by position.
 *
 * `drizzleFrom` is the directory from which drizzle-orm is resolved (by default the
 * migrations directory; another one is needed if the migrations lie outside the package with drizzle).
 */
export function readJournaledMigrations(
  migrationsFolder: string,
  options: { readonly drizzleFrom?: string } = {},
): JournaledMigration[] {
  const layout = detectMigrationLayout(migrationsFolder);
  return layout.kind === 'journal'
    ? readJournalMigrations(migrationsFolder, options.drizzleFrom)
    : readFolderMigrations(migrationsFolder, layout.folders, options.drizzleFrom);
}
