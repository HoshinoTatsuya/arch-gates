/**
 * Entries of a drizzle-kit 1.0 migrations directory that are not judged: Finder metadata on macOS. Anything else
 * that is not a `<14-digit timestamp>_<name>/migration.sql` folder is a violation (the 1.0 migrator would skip it
 * silently, see detectMigrationLayout).
 */
export const IGNORED_MIGRATION_ENTRIES: ReadonlySet<string> = new Set(['.DS_Store']);
