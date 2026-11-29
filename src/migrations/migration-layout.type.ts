/**
 * The layout of a drizzle migrations directory: `journal` — drizzle-kit 0.45 (`meta/_journal.json` and
 * `NNNN_name.sql`), `folders` — drizzle-kit 1.0 (one `<14-digit timestamp>_<name>/migration.sql` per migration,
 * `folders` sorted as the 1.0 migrator sorts them).
 */
export type MigrationLayout =
  | { readonly kind: 'journal' }
  | { readonly kind: 'folders'; readonly folders: readonly string[] };
