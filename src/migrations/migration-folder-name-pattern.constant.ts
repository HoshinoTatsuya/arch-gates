/**
 * The name of a migration folder of drizzle-kit 1.0: a 14-digit UTC timestamp (`YYYYMMDDHHmmss`, what the 1.0
 * migrator turns into `folderMillis`), an underscore and the migration name; the SQL is in `<folder>/migration.sql`.
 * Measured on a directory written by `drizzle-kit generate` 1.0.0-rc.6
 * (src/migrations/fixtures/drizzle-kit-1.0.0-rc.6).
 */
export const MIGRATION_FOLDER_NAME_PATTERN = /^\d{14}_[^/\\]+$/;
