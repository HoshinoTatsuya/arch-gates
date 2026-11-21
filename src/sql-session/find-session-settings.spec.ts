// biome-ignore-all lint/suspicious/noTemplateCurlyInString: фикстуры — исходник TypeScript с шаблонами внутри строк
import ts from 'typescript';

import { findSessionSettings } from './find-session-settings';

const parse = (code: string): ts.SourceFile =>
  ts.createSourceFile(
    'db.ts',
    `declare const sql: any, v: any, t: any, n: any;\n${code}\n`,
    ts.ScriptTarget.Latest,
    true,
  );

const forms = (code: string): string[] => findSessionSettings(parse(code)).map((site) => site.form);

/**
 * Класс «сессионное состояние под transaction-пулером»: каждая форма — ровно
 * одна находка; ближайший законный двойник — ни одной.
 */
describe('findSessionSettings: класс сессионного состояния в исходниках', () => {
  const FORMS: ReadonlyArray<readonly [string, string, string]> = [
    ['SET параметра', "export const q = 'SET app.tenant_id = 1';", 'SET без LOCAL'],
    ['SET SESSION', "export const q = 'SET SESSION statement_timeout = 0';", 'SET без LOCAL'],
    ['SET … TO', "export const q = 'set search_path to app, public';", 'SET без LOCAL'],
    ['SET TIME ZONE', 'export const q = "SET TIME ZONE \'UTC\'";', 'SET без LOCAL'],
    [
      'SET SESSION CHARACTERISTICS',
      "export const q = 'SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY';",
      'SET без LOCAL',
    ],
    ['SET ROLE', "export const q = 'SET ROLE reader';", 'SET без LOCAL'],
    ['SET SESSION AUTHORIZATION', "export const q = 'SET SESSION AUTHORIZATION admin';", 'SET без LOCAL'],
    ['RESET параметра', "export const q = 'RESET app.tenant_id';", 'RESET'],
    ['RESET ALL', "export const q = 'RESET ALL';", 'RESET'],
    ['RESET ROLE', "export const q = 'reset role';", 'RESET'],
    ['RESET SESSION AUTHORIZATION', "export const q = 'RESET SESSION AUTHORIZATION';", 'RESET'],
    [
      'set_config(…, false)',
      'export const q = "SELECT set_config(\'app.t\', $1, false)";',
      'set_config без is_local = true',
    ],
    [
      'set_config(…, $2) — параметр',
      'export const q = "SELECT set_config(\'app.t\', $1, $2)";',
      'set_config без is_local = true',
    ],
    [
      'set_config(…, выражение)',
      'export const q = "SELECT set_config(\'app.t\', $1, is_local)";',
      'set_config без is_local = true',
    ],
    [
      'set_config(…, NOT true)',
      'export const q = "SELECT set_config(\'app.t\', $1, NOT true)";',
      'set_config без is_local = true',
    ],
    [
      'set_config с вложенными скобками',
      "export const q = \"SELECT set_config('app.t', coalesce($1, 'x'), false)\";",
      'set_config без is_local = true',
    ],
    [
      'pg_catalog.set_config',
      'export const q = "SELECT pg_catalog.set_config(\'app.t\', $1, false)";',
      'set_config без is_local = true',
    ],
    [
      '"set_config" в кавычках',
      "export const q = 'SELECT \"set_config\"(\\'app.t\\', $1, false)';",
      'set_config без is_local = true',
    ],
    [
      'set_config, is_local — подстановка',
      "export const q = sql`SELECT set_config('app.t', ${t}, ${v})`;",
      'set_config без is_local = true',
    ],
    [
      'set_config конкатенацией',
      "export const q = \"SELECT set_config('app.t', \" + t + ', false)';",
      'set_config без is_local = true',
    ],
    [
      'CREATE TEMP TABLE',
      "export const q = 'CREATE TEMP TABLE t (id int)';",
      'временная таблица без ON COMMIT DROP',
    ],
    [
      'CREATE TEMPORARY TABLE AS',
      "export const q = 'CREATE TEMPORARY TABLE t AS SELECT 1';",
      'временная таблица без ON COMMIT DROP',
    ],
    [
      'CREATE LOCAL TEMP TABLE',
      "export const q = 'CREATE LOCAL TEMP TABLE t (id int)';",
      'временная таблица без ON COMMIT DROP',
    ],
    [
      'TEMP TABLE ON COMMIT PRESERVE ROWS',
      "export const q = 'CREATE TEMP TABLE t (id int) ON COMMIT PRESERVE ROWS';",
      'временная таблица без ON COMMIT DROP',
    ],
    [
      'TEMP TABLE ON COMMIT DELETE ROWS',
      "export const q = 'CREATE TEMP TABLE t (id int) ON COMMIT DELETE ROWS';",
      'временная таблица без ON COMMIT DROP',
    ],
    [
      'CREATE TEMP SEQUENCE',
      "export const q = 'CREATE TEMP SEQUENCE s';",
      'временная последовательность или представление',
    ],
    [
      'CREATE OR REPLACE TEMP VIEW',
      "export const q = 'CREATE OR REPLACE TEMP VIEW w AS SELECT 1';",
      'временная последовательность или представление',
    ],
    ['SELECT … INTO TEMP', "export const q = 'SELECT * INTO TEMP t FROM x';", 'SELECT … INTO TEMP'],
    ['таблица в pg_temp', "export const q = 'CREATE TABLE pg_temp.t (id int)';", 'объект в pg_temp'],
    [
      'функция в pg_temp',
      "export const q = 'CREATE FUNCTION pg_temp.f() RETURNS int AS $$ SELECT 1 $$ LANGUAGE sql';",
      'объект в pg_temp',
    ],
    [
      'DECLARE … WITH HOLD',
      "export const q = 'DECLARE c CURSOR WITH HOLD FOR SELECT 1';",
      'курсор WITH HOLD',
    ],
    [
      'DECLARE NO SCROLL … WITH HOLD',
      "export const q = 'DECLARE c NO SCROLL CURSOR WITH HOLD FOR SELECT 1';",
      'курсор WITH HOLD',
    ],
    ['PREPARE', "export const q = 'PREPARE q(int) AS SELECT $1';", 'PREPARE'],
    ['DEALLOCATE', "export const q = 'DEALLOCATE ALL';", 'DEALLOCATE'],
    ['LISTEN', "export const q = 'LISTEN jobs';", 'LISTEN/UNLISTEN'],
    ['UNLISTEN *', "export const q = 'UNLISTEN *';", 'LISTEN/UNLISTEN'],
    ['LISTEN подстановкой', 'export const q = sql`LISTEN ${n}`;', 'LISTEN/UNLISTEN'],
    ['pg_advisory_lock', "export const q = 'SELECT pg_advisory_lock(1)';", 'сессионный advisory-лок'],
    ['pg_try_advisory_lock', "export const q = 'SELECT pg_try_advisory_lock(1)';", 'сессионный advisory-лок'],
    [
      'pg_advisory_lock_shared',
      "export const q = 'SELECT pg_advisory_lock_shared(1)';",
      'сессионный advisory-лок',
    ],
    ['pg_advisory_unlock', "export const q = 'SELECT pg_advisory_unlock(1)';", 'сессионный advisory-лок'],
    [
      'pg_advisory_unlock_all',
      "export const q = 'SELECT pg_advisory_unlock_all()';",
      'pg_advisory_unlock_all',
    ],
    [
      'pg_catalog.pg_advisory_lock',
      "export const q = 'SELECT pg_catalog.pg_advisory_lock(1)';",
      'сессионный advisory-лок',
    ],
    [
      '"pg_advisory_lock" в кавычках',
      'export const q = \'SELECT "pg_advisory_lock"(1)\';',
      'сессионный advisory-лок',
    ],
    ['DISCARD', "export const q = 'DISCARD ALL';", 'DISCARD'],
    ['LOAD', 'export const q = "LOAD \'auto_explain\'";', 'LOAD'],
    ['dblink_connect', "export const q = \"SELECT dblink_connect('c', 'host=x')\";", 'dblink_connect'],
    ['SET после комментария --', "export const q = '-- шапка\\nSET app.x = 1';", 'SET без LOCAL'],
    ['SET после комментария /* */', "export const q = '/* шапка */ SET app.x = 1';", 'SET без LOCAL'],
    ['SET после строки с --', 'export const q = "SELECT \'--\'; SET app.x = 1";', 'SET без LOCAL'],
    ['SET в DO-блоке', "export const q = 'DO $$ BEGIN SET app.x = 1; END $$';", 'SET без LOCAL'],
    [
      'EXECUTE литерала в DO-блоке',
      'export const q = "DO $$ BEGIN EXECUTE \'SET app.x = 1\'; END $$";',
      'SET без LOCAL',
    ],
    [
      'EXECUTE format в DO-блоке',
      'export const q = "DO $$ BEGIN EXECUTE format(\'SET %I = %L\', n, v); END $$";',
      'SET без LOCAL',
    ],
    [
      'EXECUTE переменной в DO-блоке — не разобрано',
      'export const q = "DO $$ DECLARE s text; BEGIN EXECUTE s; END $$";',
      'не разобрано: EXECUTE без строки — что исполнится, не видно',
    ],
    ['вложенный шаблон', 'export const q = sql`SELECT ${sql`SET app.x = 1`}`;', 'SET без LOCAL'],
    [
      'начало оператора — подстановка',
      'export const q = sql`${v} app.tenant_id = ${t}`;',
      'не разобрано: команда оператора — подстановка',
    ],
    [
      'область SET — подстановка',
      'export const q = sql`SET ${v} app.tenant_id = ${t}`;',
      'не разобрано: LOCAL или SESSION у SET — подстановка',
    ],
    ['фрагмент SET … = ', "export const q = 'SET app.tenant_id = ' + t;", 'SET без LOCAL'],
    [
      'фрагмент SET … = без значения',
      "export const q = ['SET app.tenant_id =', t].join(' ');",
      'SET без LOCAL',
    ],
    [
      'TEMP TABLE в неразобранном тексте: ON COMMIT DROP за кавычкой',
      'export const q = "CREATE TEMP TABLE t AS SELECT \' ON COMMIT DROP";',
      "не разобрано (незакрытый литерал '…), похоже на «временная таблица без ON COMMIT DROP»",
    ],
    [
      'незакрытая строка после LISTEN — не разобрано',
      'export const q = "LISTEN jobs; SELECT \'oops";',
      "не разобрано (незакрытый литерал '…), похоже на «LISTEN/UNLISTEN»",
    ],
  ];

  it.each(FORMS)('%s — находка', (_name, code, form) => {
    expect(forms(code)).toEqual([form]);
  });

  const TWINS: ReadonlyArray<readonly [string, string]> = [
    ['SET LOCAL', "export const q = 'SET LOCAL app.tenant_id = 1';"],
    ['SET LOCAL ROLE', "export const q = 'SET LOCAL ROLE reader';"],
    ['SET TRANSACTION', "export const q = 'SET TRANSACTION ISOLATION LEVEL SERIALIZABLE';"],
    ['SET CONSTRAINTS', "export const q = 'SET CONSTRAINTS ALL DEFERRED';"],
    ['set_config(…, true)', 'export const q = "SELECT set_config(\'app.t\', $1, true)";'],
    [
      'pg_catalog.set_config(…, true)',
      'export const q = "SELECT pg_catalog.set_config(\'app.t\', $1, true)";',
    ],
    [
      'set_config(вложенные скобки, true)',
      "export const q = \"SELECT set_config('app.t', coalesce($1, ''), true)\";",
    ],
    ['set_config(…, true) шаблоном', "export const q = sql`SELECT set_config('app.t', ${t}, true)`;"],
    ['TEMP TABLE ON COMMIT DROP', "export const q = 'CREATE TEMP TABLE t (id int) ON COMMIT DROP';"],
    [
      'TEMP TABLE ON COMMIT DROP AS',
      "export const q = 'CREATE TEMPORARY TABLE t ON COMMIT DROP AS SELECT 1';",
    ],
    ['pg_advisory_xact_lock', "export const q = 'SELECT pg_advisory_xact_lock(1)';"],
    ['pg_try_advisory_xact_lock_shared', "export const q = 'SELECT pg_try_advisory_xact_lock_shared(1)';"],
    ['курсор без HOLD', "export const q = 'DECLARE c CURSOR FOR SELECT 1';"],
    ['курсор WITHOUT HOLD', "export const q = 'DECLARE c CURSOR WITHOUT HOLD FOR SELECT 1';"],
    ['UPDATE … SET', "export const q = 'UPDATE t SET a = 1';"],
    ['UPDATE … SET на новой строке', "export const q = 'UPDATE t\\nSET a = 1';"],
    ['ALTER ROLE … SET', "export const q = 'ALTER ROLE app SET search_path = app';"],
    [
      'функция с SET',
      "export const q = 'CREATE FUNCTION f() RETURNS int SET search_path = app AS $$ SELECT 1 $$ LANGUAGE sql';",
    ],
    ['SET в строке', 'export const q = "SELECT \'SET app.x = 1\'";'],
    ['; SET в строке', 'export const q = "SELECT \';SET app.x = 1\'";'],
    ['SET в комментарии --', "export const q = 'SELECT 1 -- SET app.x = 1';"],
    ['LISTEN в комментарии /* */', "export const q = 'SELECT 1 /* LISTEN x */';"],
    ['RESET и LISTEN в данных', 'export const q = "INSERT INTO log (msg) VALUES (\'RESET ALL; LISTEN x\')";'],
    ['SET в теле-данных $$', "export const q = 'SELECT $$SET app.x = 1$$::text';"],
    ['advisory в строке', 'export const q = "SELECT \'pg_advisory_lock(1)\'";'],
    ['проза: Set up', "export const q = 'Set up your account';"],
    ['проза: Reset password', "export const q = 'Reset password';"],
    ['проза: Listen to', "export const q = 'Listen to the radio';"],
    ['проза: Discard all', "export const q = 'Discard all';"],
    ['проза: Prepare', "export const q = 'Prepare the report';"],
    ['проза с апострофом', 'export const q = "Don\'t forget to set it";'],
    ['проза о SET LOCAL с апострофом', 'export const q = "SET LOCAL can\'t work outside a transaction";'],
    ['команда Redis', "export const q = ['SET', 'key', '1'];"],
    ['скрипт Lua с SET', 'export const q = "redis.call(\'SET\', KEYS[1], ARGV[1])";'],
    ['флаг CLI', "export const q = '--set-config=false';"],
    ['слово temp', "export const q = 'temp';"],
    ['UPDATE … SET шаблоном', 'export const q = sql`UPDATE t SET a = ${v} WHERE id = ${t}`;'],
    ['оператор с подстановки, не настройка', 'export const q = sql`${v} WHERE id = ${t}`;'],
    ['комментарий TypeScript', '// SET app.x = 1\nexport const q = 1;'],
    ['ALTER DATABASE … SET', "export const q = 'ALTER DATABASE d SET timezone TO UTC';"],
    ['PREPARE TRANSACTION', 'export const q = "PREPARE TRANSACTION \'tx1\'";'],
    ['onDelete drizzle', "export const q = { onDelete: 'set null' };"],
    ['текст ошибки шаблоном', 'export const q = `SET ${v} не поддержан подделкой`;'],
    ['исходник регулярки', 'export const q = String.raw`SET ?\\((?:fillfactor ?= ?[0-9]+)+\\)`;'],
  ];

  it.each(TWINS)('%s — не находка', (_name, code) => {
    expect(findSessionSettings(parse(code))).toEqual([]);
  });
});
