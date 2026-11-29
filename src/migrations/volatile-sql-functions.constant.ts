import { deepFreeze } from '../deep-freeze';

/**
 * Volatile functions that occur in the DEFAULT of a new column: with them
 * Postgres cannot write the value once into the catalog and rewrites the
 * table. `now()`/`CURRENT_TIMESTAMP` are STABLE, no rewrite is needed, so they
 * are not here.
 */
export const VOLATILE_SQL_FUNCTIONS = [
  'clock_timestamp',
  'timeofday',
  'random',
  'gen_random_uuid',
  'uuid_generate_v1',
  'uuid_generate_v1mc',
  'uuid_generate_v4',
  'uuidv7',
  'uuidv4',
  'nextval',
  'txid_current',
] as const;

deepFreeze(VOLATILE_SQL_FUNCTIONS);
