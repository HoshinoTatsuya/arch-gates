import { deepFreeze } from '../deep-freeze';

/**
 * Волатильные функции, которые встречаются в DEFAULT новой колонки: с ними
 * Postgres не может записать значение один раз в каталог и переписывает
 * таблицу. `now()`/`CURRENT_TIMESTAMP` — STABLE, перепись не нужна, поэтому их
 * здесь нет.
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
