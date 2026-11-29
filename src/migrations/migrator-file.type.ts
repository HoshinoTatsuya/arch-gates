/**
 * What drizzle-orm's `readMigrationFiles` returns per migration (the fields the gates read). `name` is the
 * migration folder name; only drizzle-orm 1.0 returns it (the 0.45 migrator has no name, the journal has the tag).
 */
export interface MigratorFile {
  readonly sql: readonly string[];
  readonly hash: string;
  readonly folderMillis: number;
  readonly name?: unknown;
}
