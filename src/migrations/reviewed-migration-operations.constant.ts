import { deepFreeze } from '../deep-freeze';

/**
 * Операции миграции, которые проходят только записью в allowlist с причиной
 * (expand/contract): каждая удаляет, сужает, переименовывает или молча меняет
 * то, что читает или пишет работающая рядом прежняя версия приложения.
 *
 *  - DROP объекта, `DROP COLUMN`, `DROP CONSTRAINT` — прежние запросы упираются
 *    в отсутствующий объект, снятое ограничение перестаёт держать данные;
 *  - `ALTER COLUMN … TYPE` — перезапись таблицы под ACCESS EXCLUSIVE и новый смысл
 *    значения для прежнего кода (расширение varchar с замером
 *    `pg_relation_filenode` — тоже сюда, причиной с замером);
 *  - `SET NOT NULL`, `ADD COLUMN … NOT NULL` без DEFAULT, `DROP DEFAULT` — вставки
 *    прежней версии, не знающей колонки, начинают отказывать;
 *  - `ADD CONSTRAINT` на таблице, созданной не в этой миграции (CHECK, UNIQUE,
 *    PRIMARY KEY, FOREIGN KEY, EXCLUDE; с NOT VALID тоже) — то же сужение:
 *    вставки и обновления прежней версии начинают отказывать; без NOT VALID
 *    вдобавок проверка всей таблицы под блокировкой. Сюда же ограничение в
 *    определении новой колонки (`ADD COLUMN … REFERENCES|UNIQUE|CHECK|PRIMARY
 *    KEY`) и `ADD PRIMARY KEY USING INDEX` (колонки становятся NOT NULL под
 *    ACCESS EXCLUSIVE);
 *  - `CREATE UNIQUE INDEX` на таблице, созданной не в этой миграции (с
 *    CONCURRENTLY тоже), — то же сужение, что `ADD CONSTRAINT … UNIQUE`:
 *    вставка прежней версии с повтором значения отказывает, а дубли в лежащих
 *    строках роняют построение посреди выкатки;
 *  - `RENAME` — прежние запросы по старому имени отказывают;
 *  - `DO` — процедурный блок гейт не разбирает: что он делает, подтверждает
 *    человек (проверка данных перед необратимым шагом — нормальный случай);
 *  - `DELETE` (оператор и CTE `WITH … DELETE`) — строки исчезают и для прежней
 *    версии приложения рядом, и для клиентов (например, перенос записей в
 *    архив);
 *  - `REPLACE FUNCTION` (`CREATE OR REPLACE FUNCTION`) — новое тело живой
 *    функции без единой ошибки: прежняя версия получает другое поведение, а
 *    индексы по выражениям на IMMUTABLE-функции остаются посчитанными старым
 *    телом, пока их не перестроят (например, индексы на функциях
 *    нормализации домена);
 *  - `REPLACE PROCEDURE` (`CREATE OR REPLACE PROCEDURE`) — то же, что REPLACE
 *    FUNCTION: прежняя версия, вызывающая процедуру, молча получает другое
 *    поведение;
 *  - `DROP FUNCTION`, `DROP PROCEDURE` — вызов прежней версии отказывает
 *    («does not exist»); объект — имя без аргументов, перегрузки одного имени
 *    покрывает одна запись;
 *  - `REPLACE VIEW` (`CREATE OR REPLACE VIEW`) — прежняя версия, читающая
 *    представление, молча получает другой результат.
 *
 * Не здесь, а аддитивно: `CREATE INDEX CONCURRENTLY` (запись не блокируется),
 * `CREATE VIEW` и `CREATE MATERIALIZED VIEW`, `CREATE TABLE … AS` (новый
 * объект; запрос — только чтение), `VALIDATE CONSTRAINT` (сужение случилось
 * при ADD … NOT VALID — находка там; проверка лежащих строк идёт под SHARE
 * UPDATE EXCLUSIVE, чтение и запись не блокирует). `DROP INDEX CONCURRENTLY` —
 * это `DROP INDEX`: объект пропадает, как и без CONCURRENTLY.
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
