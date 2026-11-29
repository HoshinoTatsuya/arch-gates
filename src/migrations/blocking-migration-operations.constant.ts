import { deepFreeze } from '../deep-freeze';

/**
 * Migration operations that hold a table lock for longer than an instant: on
 * a live table they stop writes (or reads too) for the whole time they run:
 *  - `CREATE INDEX` without CONCURRENTLY (and `CREATE UNIQUE INDEX`): SHARE for the whole
 *    build, writes to the table stand still;
 *  - `REINDEX` without CONCURRENTLY: the same for the rebuild;
 *  - `ADD COLUMN VOLATILE DEFAULT`: a DEFAULT with a volatile function
 *    (`clock_timestamp()`, `gen_random_uuid()`, `random()`, `nextval`, the type
 *    `serial`) and `ADD COLUMN STORED GENERATED`: a table rewrite under ACCESS
 *    EXCLUSIVE (Postgres 11+ cannot apply a non-stable DEFAULT without a rewrite);
 *  - `ADD FOREIGN KEY` and `ADD CHECK` without NOT VALID: a check of all rows under
 *    the lock (for a foreign key, also of the table it references);
 *  - `ADD UNIQUE`/`ADD PRIMARY KEY` without `USING INDEX`: the index is built under
 *    ACCESS EXCLUSIVE;
 *  - `SET NOT NULL` without a proof: a full scan under ACCESS EXCLUSIVE.
 *    The proof is a validated constraint `CHECK (col IS NOT NULL)` earlier
 *    in the journal (`ADD … NOT VALID` and `VALIDATE CONSTRAINT`): Postgres 12+ then
 *    skips the scan;
 *  - `ALTER COLUMN TYPE`: a rewrite (widening a varchar is not; that is proven
 *    by measuring `pg_relation_filenode` and recorded as the reason);
 *  - `SET TABLESPACE`, `SET LOGGED|UNLOGGED`, `VACUUM FULL`, `CLUSTER`: a rewrite;
 *  - `REFRESH MATERIALIZED VIEW` without CONCURRENTLY: reads of the view stand still;
 *  - `LOCK TABLE`: an explicit lock for the whole migrator transaction.
 */
export const BLOCKING_MIGRATION_OPERATIONS = [
  'CREATE INDEX',
  'REINDEX',
  'ADD COLUMN VOLATILE DEFAULT',
  'ADD COLUMN STORED GENERATED',
  'ADD FOREIGN KEY',
  'ADD CHECK',
  'ADD UNIQUE',
  'ADD PRIMARY KEY',
  'SET NOT NULL',
  'ALTER COLUMN TYPE',
  'SET TABLESPACE',
  'SET LOGGED',
  'VACUUM FULL',
  'CLUSTER',
  'REFRESH MATERIALIZED VIEW',
  'LOCK TABLE',
] as const;

deepFreeze(BLOCKING_MIGRATION_OPERATIONS);
