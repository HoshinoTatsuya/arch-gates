import { sqlObjectName } from './sql-object-name';
import { SQL_QUALIFIED_NAME_PATTERN } from './sql-qualified-name-pattern.constant';

/**
 * The table that a migration statement creates (`CREATE TABLE …`), by its text without
 * literals; anything that is not a table creation is null.
 *
 * The gate accumulates such names over the statements of a migration: a table created earlier in
 * the same migration is not seen by any other session, and a constraint on it
 * does not affect the previous version of the application.
 *
 * `CREATE TABLE IF NOT EXISTS` is null too: on a database where the table already exists,
 * the statement creates nothing, and further in the migration it is an EXISTING one.
 *
 * `CREATE TABLE … AS <query>` is creation too: without it a constraint on a
 * table from a query would read as narrowing of an existing one.
 */
export function createdTableOf(masked: string): string | null {
  const match = new RegExp(String.raw`^CREATE TABLE (${SQL_QUALIFIED_NAME_PATTERN})(?: ?\(| AS )`, 'i').exec(
    masked.trim(),
  );
  return match === null ? null : sqlObjectName(match[1] ?? '');
}
