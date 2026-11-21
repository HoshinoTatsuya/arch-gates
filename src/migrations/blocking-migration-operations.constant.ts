import { deepFreeze } from '../deep-freeze';

/**
 * Операции миграции, которые держат блокировку таблицы дольше мгновения — на
 * живой таблице они останавливают запись (или и чтение) на всё время работы:
 *  - `CREATE INDEX` без CONCURRENTLY (и `CREATE UNIQUE INDEX`) — SHARE на всю
 *    сборку: запись в таблицу стоит;
 *  - `REINDEX` без CONCURRENTLY — то же на перестройку;
 *  - `ADD COLUMN VOLATILE DEFAULT` — DEFAULT с волатильной функцией
 *    (`clock_timestamp()`, `gen_random_uuid()`, `random()`, `nextval`, тип
 *    `serial`) и `ADD COLUMN STORED GENERATED` — перепись таблицы под ACCESS
 *    EXCLUSIVE (нестабильный DEFAULT Postgres 11+ без переписи не умеет);
 *  - `ADD FOREIGN KEY` и `ADD CHECK` без NOT VALID — проверка всех строк под
 *    блокировкой (у внешнего ключа — и таблицы, на которую он ссылается);
 *  - `ADD UNIQUE`/`ADD PRIMARY KEY` без `USING INDEX` — индекс строится под
 *    ACCESS EXCLUSIVE;
 *  - `SET NOT NULL` без доказательства — полный просмотр под ACCESS EXCLUSIVE.
 *    Доказательство — проверенное ограничение `CHECK (col IS NOT NULL)` раньше
 *    в журнале (`ADD … NOT VALID` и `VALIDATE CONSTRAINT`): Postgres 12+ тогда
 *    просмотр пропускает;
 *  - `ALTER COLUMN TYPE` — перепись (расширение varchar — нет; это доказывается
 *    замером `pg_relation_filenode` и записывается причиной);
 *  - `SET TABLESPACE`, `SET LOGGED|UNLOGGED`, `VACUUM FULL`, `CLUSTER` — перепись;
 *  - `REFRESH MATERIALIZED VIEW` без CONCURRENTLY — чтение представления стоит;
 *  - `LOCK TABLE` — явная блокировка на всю транзакцию мигратора.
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
