import { deepFreeze } from '../deep-freeze';

/**
 * The class "session state that outlives the transaction": under a pooler in
 * transaction mode (PgBouncer, Odyssey) the server connection goes to another client
 * after COMMIT, and that client gets this state.
 *
 * - `statements` are forms judged by the START of a statement (after `;`, and in
 *   the body of a DO/function also after `BEGIN`/`THEN`/`ELSE`/`LOOP`): `UPDATE t SET a`
 *   and `ALTER ROLE r SET x` are not a setting. `unless` is the legitimate form of the same
 *   command (`ON COMMIT DROP`). The forms describe the syntax of the command to the end of the
 *   statement, not one word: "Set up your account" is not `SET`. The forms
 *   "not parsed: …" mean a substitution stands where it is decided whether the command
 *   is a session one: the gate does not see this, and it is a violation, not a skip.
 * - `functions` are calls anywhere in the statement code (`pg_catalog.` and
 *   quotes around the name do not hide them).
 * - `setConfig` is `set_config(name, value, is_local)`: legitimate only with an
 *   `is_local` that is proven true in the SOURCE (the literal `true`, the string
 *   `'true'`/`'on'`/…); a `$n` parameter, an expression, a substitution — the value
 *   is visible only at run time, the gate does not prove it.
 * - `blockStart` is where a PL/pgSQL statement starts in the body of a DO/function.
 *
 * The case of commands does not matter, except for one thing: a word with a capital first letter and
 * lowercase remaining ones ("Reset password", "Listen to") is prose, not SQL.
 */
export const SESSION_SQL_FORMS = (() => {
  const part = String.raw`[\p{L}_\uE000][\p{L}\p{N}_$\uE000]*`;
  const name = String.raw`${part}(?:\s*\.\s*${part})*`;
  const value = String.raw`(?:''|[-+]?[\p{L}\p{N}_.$\uE000]+)`;
  const values = String.raw`${value}(?:\s*,\s*${value})*`;
  const re = (source: string): RegExp => new RegExp(source, 'iu');
  const forms = {
    statements: [
      {
        form: 'SET without LOCAL',
        start: re(
          String.raw`^SET\s+(?!LOCAL\b|TRANSACTION\b|CONSTRAINTS\b)(?:SESSION\s+)?(?:(?:ROLE|AUTHORIZATION)\s+${value}\s*$|TIME\s+ZONE\b|(?:SCHEMA|NAMES)\s+${value}\s*$|XML\s+OPTION\b|CHARACTERISTICS\s+AS\b|${name}\s*(?:=|\bTO\b)\s*(?:${values})?\s*$)`,
        ),
      },
      {
        form: 'not parsed: LOCAL or SESSION of SET is a substitution',
        start: re(String.raw`^SET\s+\uE000\s+${name}\s*(?:=|\bTO\b)`),
      },
      {
        form: 'not parsed: the statement command is a substitution',
        start: re(String.raw`^\uE000\s+${name}\s*(?:=|\bTO\b)`),
      },
      { form: 'RESET', start: re(String.raw`^RESET\s+(?:ALL|ROLE|SESSION\s+AUTHORIZATION|${name})\s*$`) },
      { form: 'LISTEN/UNLISTEN', start: re(String.raw`^(?:UN)?LISTEN\s+(?:\*|${name})\s*$`) },
      { form: 'PREPARE', start: re(String.raw`^PREPARE\s+${name}\s*(?:\([^)]*\)\s*)?AS\b`) },
      { form: 'DEALLOCATE', start: re(String.raw`^DEALLOCATE\s+(?:PREPARE\s+)?(?:ALL|${name})\s*$`) },
      {
        form: 'WITH HOLD cursor',
        start: re(
          String.raw`^DECLARE\s+${name}\s+(?:(?:BINARY|ASENSITIVE|INSENSITIVE|NO\s+SCROLL|SCROLL)\s+)*CURSOR\s+WITH\s+HOLD\b`,
        ),
      },
      { form: 'DISCARD', start: re(String.raw`^DISCARD\s+(?:ALL|PLANS|SEQUENCES|TEMP|TEMPORARY)\s*$`) },
      { form: 'LOAD', start: re(String.raw`^LOAD\s+(?:''|\uE000)\s*$`) },
      {
        form: 'temporary table without ON COMMIT DROP',
        start: re(String.raw`^CREATE\s+(?:(?:GLOBAL|LOCAL)\s+)?TEMP(?:ORARY)?\s+(?:UNLOGGED\s+)?TABLE\b`),
        unless: re(String.raw`\bON\s+COMMIT\s+DROP\b`),
      },
      {
        form: 'temporary sequence or view',
        start: re(
          String.raw`^CREATE\s+(?:OR\s+REPLACE\s+)?(?:(?:GLOBAL|LOCAL)\s+)?TEMP(?:ORARY)?\s+(?:RECURSIVE\s+)?(?:SEQUENCE|VIEW)\b`,
        ),
      },
      {
        form: 'object in pg_temp',
        start: re(
          String.raw`^CREATE\s+(?:OR\s+REPLACE\s+)?(?:UNLOGGED\s+)?(?:MATERIALIZED\s+|RECURSIVE\s+)?(?:TABLE|VIEW|SEQUENCE|FUNCTION|PROCEDURE|TYPE|DOMAIN)\s+(?:IF\s+NOT\s+EXISTS\s+)?pg_temp\s*\.`,
        ),
        unless: re(String.raw`^CREATE\s+(?:UNLOGGED\s+)?TABLE\b[\s\S]*\bON\s+COMMIT\s+DROP\b`),
      },
      {
        form: 'SELECT … INTO TEMP',
        start: re(
          String.raw`^(?:WITH\b|SELECT\b|\()[\s\S]*?(?<!\b(?:INSERT|MERGE)\s+)\bINTO\s+(?:(?:(?:GLOBAL|LOCAL)\s+)?TEMP(?:ORARY)?\b|(?:TABLE\s+)?pg_temp\s*\.)`,
        ),
      },
    ],
    functions: [
      {
        form: 'session advisory lock',
        pattern: re(String.raw`\bpg_(?:try_)?advisory_(?:un)?lock(?:_shared)?\s*\(`),
      },
      { form: 'pg_advisory_unlock_all', pattern: re(String.raw`\bpg_advisory_unlock_all\s*\(`) },
      { form: 'dblink_connect', pattern: re(String.raw`\bdblink_connect(?:_u)?\s*\(`) },
      {
        form: 'session replication origin',
        pattern: re(String.raw`\bpg_replication_origin_session_(?:setup|reset)\s*\(`),
      },
    ],
    setConfig: {
      form: 'set_config without is_local = true',
      call: re(String.raw`\bset_config\s*\(`),
      isLocalTrue: re(String.raw`^true(?:\s*::\s*bool(?:ean)?)?$`),
      isLocalText: re(String.raw`^''(?:\s*::\s*bool(?:ean)?)?$`),
      trueText: re(String.raw`^\s*(?:true|t|on|yes|y|1)\s*$`),
    },
    blockStart: re(String.raw`\b(?:BEGIN|THEN|ELSE|LOOP)\s+`),
    codeBodies: re(String.raw`^(?:DO\b|CREATE\s+(?:OR\s+REPLACE\s+)?(?:FUNCTION|PROCEDURE)\b)`),
    proseWord: /^\p{Lu}\p{Ll}+$/u,
  };
  deepFreeze(forms);
  return forms;
})();
