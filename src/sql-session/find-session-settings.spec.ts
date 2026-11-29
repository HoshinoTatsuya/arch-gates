// biome-ignore-all lint/suspicious/noTemplateCurlyInString: the fixtures are TypeScript source with templates inside strings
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
 * The class "session state under a transaction pooler": each form gives exactly
 * one finding; the nearest legitimate twin gives none.
 */
describe('findSessionSettings: the session state class in sources', () => {
  const FORMS: ReadonlyArray<readonly [string, string, string]> = [
    ['SET of a parameter', "export const q = 'SET app.tenant_id = 1';", 'SET without LOCAL'],
    ['SET SESSION', "export const q = 'SET SESSION statement_timeout = 0';", 'SET without LOCAL'],
    ['SET … TO', "export const q = 'set search_path to app, public';", 'SET without LOCAL'],
    ['SET TIME ZONE', 'export const q = "SET TIME ZONE \'UTC\'";', 'SET without LOCAL'],
    [
      'SET SESSION CHARACTERISTICS',
      "export const q = 'SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY';",
      'SET without LOCAL',
    ],
    ['SET ROLE', "export const q = 'SET ROLE reader';", 'SET without LOCAL'],
    ['SET SESSION AUTHORIZATION', "export const q = 'SET SESSION AUTHORIZATION admin';", 'SET without LOCAL'],
    ['RESET of a parameter', "export const q = 'RESET app.tenant_id';", 'RESET'],
    ['RESET ALL', "export const q = 'RESET ALL';", 'RESET'],
    ['RESET ROLE', "export const q = 'reset role';", 'RESET'],
    ['RESET SESSION AUTHORIZATION', "export const q = 'RESET SESSION AUTHORIZATION';", 'RESET'],
    [
      'set_config(…, false)',
      'export const q = "SELECT set_config(\'app.t\', $1, false)";',
      'set_config without is_local = true',
    ],
    [
      'set_config(…, $2) — a parameter',
      'export const q = "SELECT set_config(\'app.t\', $1, $2)";',
      'set_config without is_local = true',
    ],
    [
      'set_config(…, an expression)',
      'export const q = "SELECT set_config(\'app.t\', $1, is_local)";',
      'set_config without is_local = true',
    ],
    [
      'set_config(…, NOT true)',
      'export const q = "SELECT set_config(\'app.t\', $1, NOT true)";',
      'set_config without is_local = true',
    ],
    [
      'set_config with nested parentheses',
      "export const q = \"SELECT set_config('app.t', coalesce($1, 'x'), false)\";",
      'set_config without is_local = true',
    ],
    [
      'pg_catalog.set_config',
      'export const q = "SELECT pg_catalog.set_config(\'app.t\', $1, false)";',
      'set_config without is_local = true',
    ],
    [
      '"set_config" in quotes',
      "export const q = 'SELECT \"set_config\"(\\'app.t\\', $1, false)';",
      'set_config without is_local = true',
    ],
    [
      'set_config, is_local is a substitution',
      "export const q = sql`SELECT set_config('app.t', ${t}, ${v})`;",
      'set_config without is_local = true',
    ],
    [
      'set_config by concatenation',
      "export const q = \"SELECT set_config('app.t', \" + t + ', false)';",
      'set_config without is_local = true',
    ],
    [
      'CREATE TEMP TABLE',
      "export const q = 'CREATE TEMP TABLE t (id int)';",
      'temporary table without ON COMMIT DROP',
    ],
    [
      'CREATE TEMPORARY TABLE AS',
      "export const q = 'CREATE TEMPORARY TABLE t AS SELECT 1';",
      'temporary table without ON COMMIT DROP',
    ],
    [
      'CREATE LOCAL TEMP TABLE',
      "export const q = 'CREATE LOCAL TEMP TABLE t (id int)';",
      'temporary table without ON COMMIT DROP',
    ],
    [
      'TEMP TABLE ON COMMIT PRESERVE ROWS',
      "export const q = 'CREATE TEMP TABLE t (id int) ON COMMIT PRESERVE ROWS';",
      'temporary table without ON COMMIT DROP',
    ],
    [
      'TEMP TABLE ON COMMIT DELETE ROWS',
      "export const q = 'CREATE TEMP TABLE t (id int) ON COMMIT DELETE ROWS';",
      'temporary table without ON COMMIT DROP',
    ],
    ['CREATE TEMP SEQUENCE', "export const q = 'CREATE TEMP SEQUENCE s';", 'temporary sequence or view'],
    [
      'CREATE OR REPLACE TEMP VIEW',
      "export const q = 'CREATE OR REPLACE TEMP VIEW w AS SELECT 1';",
      'temporary sequence or view',
    ],
    ['SELECT … INTO TEMP', "export const q = 'SELECT * INTO TEMP t FROM x';", 'SELECT … INTO TEMP'],
    ['a table in pg_temp', "export const q = 'CREATE TABLE pg_temp.t (id int)';", 'object in pg_temp'],
    [
      'a function in pg_temp',
      "export const q = 'CREATE FUNCTION pg_temp.f() RETURNS int AS $$ SELECT 1 $$ LANGUAGE sql';",
      'object in pg_temp',
    ],
    [
      'DECLARE … WITH HOLD',
      "export const q = 'DECLARE c CURSOR WITH HOLD FOR SELECT 1';",
      'WITH HOLD cursor',
    ],
    [
      'DECLARE NO SCROLL … WITH HOLD',
      "export const q = 'DECLARE c NO SCROLL CURSOR WITH HOLD FOR SELECT 1';",
      'WITH HOLD cursor',
    ],
    ['PREPARE', "export const q = 'PREPARE q(int) AS SELECT $1';", 'PREPARE'],
    ['DEALLOCATE', "export const q = 'DEALLOCATE ALL';", 'DEALLOCATE'],
    ['LISTEN', "export const q = 'LISTEN jobs';", 'LISTEN/UNLISTEN'],
    ['UNLISTEN *', "export const q = 'UNLISTEN *';", 'LISTEN/UNLISTEN'],
    ['LISTEN by a substitution', 'export const q = sql`LISTEN ${n}`;', 'LISTEN/UNLISTEN'],
    ['pg_advisory_lock', "export const q = 'SELECT pg_advisory_lock(1)';", 'session advisory lock'],
    ['pg_try_advisory_lock', "export const q = 'SELECT pg_try_advisory_lock(1)';", 'session advisory lock'],
    [
      'pg_advisory_lock_shared',
      "export const q = 'SELECT pg_advisory_lock_shared(1)';",
      'session advisory lock',
    ],
    ['pg_advisory_unlock', "export const q = 'SELECT pg_advisory_unlock(1)';", 'session advisory lock'],
    [
      'pg_advisory_unlock_all',
      "export const q = 'SELECT pg_advisory_unlock_all()';",
      'pg_advisory_unlock_all',
    ],
    [
      'pg_catalog.pg_advisory_lock',
      "export const q = 'SELECT pg_catalog.pg_advisory_lock(1)';",
      'session advisory lock',
    ],
    [
      '"pg_advisory_lock" in quotes',
      'export const q = \'SELECT "pg_advisory_lock"(1)\';',
      'session advisory lock',
    ],
    ['DISCARD', "export const q = 'DISCARD ALL';", 'DISCARD'],
    ['LOAD', 'export const q = "LOAD \'auto_explain\'";', 'LOAD'],
    ['dblink_connect', "export const q = \"SELECT dblink_connect('c', 'host=x')\";", 'dblink_connect'],
    ['SET after a -- comment', "export const q = '-- header\\nSET app.x = 1';", 'SET without LOCAL'],
    ['SET after a /* */ comment', "export const q = '/* header */ SET app.x = 1';", 'SET without LOCAL'],
    ['SET after a string with --', 'export const q = "SELECT \'--\'; SET app.x = 1";', 'SET without LOCAL'],
    ['SET in a DO block', "export const q = 'DO $$ BEGIN SET app.x = 1; END $$';", 'SET without LOCAL'],
    [
      'EXECUTE of a literal in a DO block',
      'export const q = "DO $$ BEGIN EXECUTE \'SET app.x = 1\'; END $$";',
      'SET without LOCAL',
    ],
    [
      'EXECUTE format in a DO block',
      'export const q = "DO $$ BEGIN EXECUTE format(\'SET %I = %L\', n, v); END $$";',
      'SET without LOCAL',
    ],
    [
      'EXECUTE of a variable in a DO block is not parsed',
      'export const q = "DO $$ DECLARE s text; BEGIN EXECUTE s; END $$";',
      'not parsed: EXECUTE without a string — what gets executed is not visible',
    ],
    ['a nested template', 'export const q = sql`SELECT ${sql`SET app.x = 1`}`;', 'SET without LOCAL'],
    [
      'the start of the statement is a substitution',
      'export const q = sql`${v} app.tenant_id = ${t}`;',
      'not parsed: the statement command is a substitution',
    ],
    [
      'the scope of SET is a substitution',
      'export const q = sql`SET ${v} app.tenant_id = ${t}`;',
      'not parsed: LOCAL or SESSION of SET is a substitution',
    ],
    ['a fragment SET … = ', "export const q = 'SET app.tenant_id = ' + t;", 'SET without LOCAL'],
    [
      'a fragment SET … = without a value',
      "export const q = ['SET app.tenant_id =', t].join(' ');",
      'SET without LOCAL',
    ],
    [
      'TEMP TABLE in unparsed text: ON COMMIT DROP behind a quote',
      'export const q = "CREATE TEMP TABLE t AS SELECT \' ON COMMIT DROP";',
      'not parsed (unclosed literal \'…), looks like "temporary table without ON COMMIT DROP"',
    ],
    [
      'an unclosed string after LISTEN is not parsed',
      'export const q = "LISTEN jobs; SELECT \'oops";',
      'not parsed (unclosed literal \'…), looks like "LISTEN/UNLISTEN"',
    ],
  ];

  it.each(FORMS)('%s is a finding', (_name, code, form) => {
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
      'set_config(nested parentheses, true)',
      "export const q = \"SELECT set_config('app.t', coalesce($1, ''), true)\";",
    ],
    ['set_config(…, true) as a template', "export const q = sql`SELECT set_config('app.t', ${t}, true)`;"],
    ['TEMP TABLE ON COMMIT DROP', "export const q = 'CREATE TEMP TABLE t (id int) ON COMMIT DROP';"],
    [
      'TEMP TABLE ON COMMIT DROP AS',
      "export const q = 'CREATE TEMPORARY TABLE t ON COMMIT DROP AS SELECT 1';",
    ],
    ['pg_advisory_xact_lock', "export const q = 'SELECT pg_advisory_xact_lock(1)';"],
    ['pg_try_advisory_xact_lock_shared', "export const q = 'SELECT pg_try_advisory_xact_lock_shared(1)';"],
    ['a cursor without HOLD', "export const q = 'DECLARE c CURSOR FOR SELECT 1';"],
    ['a cursor WITHOUT HOLD', "export const q = 'DECLARE c CURSOR WITHOUT HOLD FOR SELECT 1';"],
    ['UPDATE … SET', "export const q = 'UPDATE t SET a = 1';"],
    ['UPDATE … SET on a new line', "export const q = 'UPDATE t\\nSET a = 1';"],
    ['ALTER ROLE … SET', "export const q = 'ALTER ROLE app SET search_path = app';"],
    [
      'a function with SET',
      "export const q = 'CREATE FUNCTION f() RETURNS int SET search_path = app AS $$ SELECT 1 $$ LANGUAGE sql';",
    ],
    ['SET in a string', 'export const q = "SELECT \'SET app.x = 1\'";'],
    ['; SET in a string', 'export const q = "SELECT \';SET app.x = 1\'";'],
    ['SET in a -- comment', "export const q = 'SELECT 1 -- SET app.x = 1';"],
    ['LISTEN in a /* */ comment', "export const q = 'SELECT 1 /* LISTEN x */';"],
    [
      'RESET and LISTEN in data',
      'export const q = "INSERT INTO log (msg) VALUES (\'RESET ALL; LISTEN x\')";',
    ],
    ['SET in a $$ data body', "export const q = 'SELECT $$SET app.x = 1$$::text';"],
    ['advisory in a string', 'export const q = "SELECT \'pg_advisory_lock(1)\'";'],
    ['prose: Set up', "export const q = 'Set up your account';"],
    ['prose: Reset password', "export const q = 'Reset password';"],
    ['prose: Listen to', "export const q = 'Listen to the radio';"],
    ['prose: Discard all', "export const q = 'Discard all';"],
    ['prose: Prepare', "export const q = 'Prepare the report';"],
    ['prose with an apostrophe', 'export const q = "Don\'t forget to set it";'],
    [
      'prose about SET LOCAL with an apostrophe',
      'export const q = "SET LOCAL can\'t work outside a transaction";',
    ],
    ['a Redis command', "export const q = ['SET', 'key', '1'];"],
    ['a Lua script with SET', 'export const q = "redis.call(\'SET\', KEYS[1], ARGV[1])";'],
    ['a CLI flag', "export const q = '--set-config=false';"],
    ['the word temp', "export const q = 'temp';"],
    ['UPDATE … SET as a template', 'export const q = sql`UPDATE t SET a = ${v} WHERE id = ${t}`;'],
    ['a statement from a substitution, not a setting', 'export const q = sql`${v} WHERE id = ${t}`;'],
    ['a TypeScript comment', '// SET app.x = 1\nexport const q = 1;'],
    ['ALTER DATABASE … SET', "export const q = 'ALTER DATABASE d SET timezone TO UTC';"],
    ['PREPARE TRANSACTION', 'export const q = "PREPARE TRANSACTION \'tx1\'";'],
    ['onDelete drizzle', "export const q = { onDelete: 'set null' };"],
    ['an error text as a template', 'export const q = `SET ${v} is not supported by the fake`;'],
    ['a regular expression source', 'export const q = String.raw`SET ?\\((?:fillfactor ?= ?[0-9]+)+\\)`;'],
  ];

  it.each(TWINS)('%s is not a finding', (_name, code) => {
    expect(findSessionSettings(parse(code))).toEqual([]);
  });
});
