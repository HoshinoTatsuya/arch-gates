import { deepFreeze } from '../deep-freeze';

/**
 * Migration operations that pass only through an allowlist entry with a reason
 * (expand/contract): each one removes, narrows, renames or silently changes
 * what the previous version of the application running next to it reads or writes.
 *
 *  - DROP of an object, `DROP COLUMN`, `DROP CONSTRAINT` — previous queries hit
 *    a missing object, a removed constraint stops holding the data;
 *  - `ALTER COLUMN … TYPE` — a table rewrite under ACCESS EXCLUSIVE and a new meaning
 *    of the value for the previous code (widening a varchar with a
 *    `pg_relation_filenode` measurement goes here too, with the measurement as the reason);
 *  - `SET NOT NULL`, `ADD COLUMN … NOT NULL` without DEFAULT, `DROP DEFAULT` — inserts
 *    of the previous version, which does not know the column, start failing;
 *  - `ADD CONSTRAINT` on a table not created in this migration (CHECK, UNIQUE,
 *    PRIMARY KEY, FOREIGN KEY, EXCLUDE; with NOT VALID too) — the same narrowing:
 *    inserts and updates of the previous version start failing; without NOT VALID
 *    in addition a check of the whole table under a lock. A constraint in the
 *    definition of a new column (`ADD COLUMN … REFERENCES|UNIQUE|CHECK|PRIMARY
 *    KEY`) and `ADD PRIMARY KEY USING INDEX` (the columns become NOT NULL under
 *    ACCESS EXCLUSIVE);
 *  - `CREATE UNIQUE INDEX` on a table not created in this migration (with
 *    CONCURRENTLY too) — the same narrowing as `ADD CONSTRAINT … UNIQUE`:
 *    an insert of the previous version repeating a value fails, and duplicates in existing
 *    rows fail the build in the middle of the rollout;
 *  - `RENAME` — previous queries by the old name fail;
 *  - `DO` — the gate does not parse a procedural block: what it does is confirmed by
 *    a human (a data check before an irreversible step is a normal case);
 *  - `DELETE` (the statement and the CTE `WITH … DELETE`) — rows disappear both for the previous
 *    version of the application next to it and for clients (for example, moving records to an
 *    archive);
 *  - `REPLACE FUNCTION` (`CREATE OR REPLACE FUNCTION`) — a new body of a live
 *    function without a single error: the previous version gets different behaviour, and
 *    indexes on expressions over IMMUTABLE functions stay computed by the old
 *    body until they are rebuilt (for example, indexes on domain
 *    normalization functions);
 *  - `REPLACE PROCEDURE` (`CREATE OR REPLACE PROCEDURE`) — the same as REPLACE
 *    FUNCTION: the previous version calling the procedure silently gets different
 *    behaviour;
 *  - `DROP FUNCTION`, `DROP PROCEDURE` — a call of the previous version fails
 *    ("does not exist"); the object is the name without arguments, overloads of one name
 *    are covered by one entry;
 *  - `REPLACE VIEW` (`CREATE OR REPLACE VIEW`) — the previous version reading the
 *    view silently gets a different result.
 *
 * Not here but additive: `CREATE INDEX CONCURRENTLY` (writes are not blocked),
 * `CREATE VIEW` and `CREATE MATERIALIZED VIEW`, `CREATE TABLE … AS` (a new
 * object; the query is only a read), `VALIDATE CONSTRAINT` (the narrowing happened
 * at ADD … NOT VALID — the finding is there; checking existing rows runs under SHARE
 * UPDATE EXCLUSIVE and does not block reads or writes). `DROP INDEX CONCURRENTLY`
 * is `DROP INDEX`: the object disappears, as without CONCURRENTLY.
 */
export const REVIEWED_MIGRATION_OPERATIONS = [
  'DROP TABLE',
  'DROP TYPE',
  'DROP INDEX',
  'DROP VIEW',
  'DROP MATERIALIZED VIEW',
  'DROP SEQUENCE',
  'DROP EXTENSION',
  'DROP SCHEMA',
  'DROP DOMAIN',
  'DROP COLUMN',
  'DROP CONSTRAINT',
  'DROP DEFAULT',
  'ALTER COLUMN TYPE',
  'SET NOT NULL',
  'ADD COLUMN NOT NULL',
  'ADD CONSTRAINT',
  'CREATE UNIQUE INDEX',
  'RENAME',
  'DO',
  'DELETE',
  'REPLACE FUNCTION',
  'REPLACE PROCEDURE',
  'DROP FUNCTION',
  'DROP PROCEDURE',
  'REPLACE VIEW',
] as const;

deepFreeze(REVIEWED_MIGRATION_OPERATIONS);
