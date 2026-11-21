import { deepFreeze } from '../deep-freeze';

/**
 * Класс «сессионное состояние, переживающее транзакцию»: под пулером в режиме
 * транзакций (PgBouncer, Odyssey) серверное соединение после COMMIT достаётся
 * другому клиенту, и это состояние получает он.
 *
 * - `statements` — формы, которые судятся по НАЧАЛУ оператора (после `;`, а в
 *   теле DO/функции — и после `BEGIN`/`THEN`/`ELSE`/`LOOP`): `UPDATE t SET a`
 *   и `ALTER ROLE r SET x` — не настройка. `unless` — законная форма той же
 *   команды (`ON COMMIT DROP`). Формы описывают синтаксис команды до конца
 *   оператора, а не одно слово: «Set up your account» — не `SET`. Формы
 *   «не разобрано: …» — подстановка стоит там, где решается, сессионная ли
 *   команда: гейт этого не видит, и это нарушение, а не пропуск.
 * - `functions` — вызовы в любом месте кода оператора (`pg_catalog.` и
 *   кавычки имени не прячут).
 * - `setConfig` — `set_config(имя, значение, is_local)`: законен только
 *   `is_local`, который в ИСХОДНИКЕ доказан как true (литерал `true`, строка
 *   `'true'`/`'on'`/…); параметр `$n`, выражение, подстановка — значение
 *   видно только во время выполнения, гейт его не доказывает.
 * - `blockStart` — где в теле DO/функции начинается оператор PL/pgSQL.
 *
 * Регистр команд не важен, кроме одного: слово с заглавной первой буквой и
 * строчными остальными («Reset password», «Listen to») — проза, не SQL.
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
        form: 'SET без LOCAL',
        start: re(
          String.raw`^SET\s+(?!LOCAL\b|TRANSACTION\b|CONSTRAINTS\b)(?:SESSION\s+)?(?:(?:ROLE|AUTHORIZATION)\s+${value}\s*$|TIME\s+ZONE\b|(?:SCHEMA|NAMES)\s+${value}\s*$|XML\s+OPTION\b|CHARACTERISTICS\s+AS\b|${name}\s*(?:=|\bTO\b)\s*(?:${values})?\s*$)`,
        ),
      },
      {
        form: 'не разобрано: LOCAL или SESSION у SET — подстановка',
        start: re(String.raw`^SET\s+\uE000\s+${name}\s*(?:=|\bTO\b)`),
      },
      {
        form: 'не разобрано: команда оператора — подстановка',
        start: re(String.raw`^\uE000\s+${name}\s*(?:=|\bTO\b)`),
      },
      { form: 'RESET', start: re(String.raw`^RESET\s+(?:ALL|ROLE|SESSION\s+AUTHORIZATION|${name})\s*$`) },
      { form: 'LISTEN/UNLISTEN', start: re(String.raw`^(?:UN)?LISTEN\s+(?:\*|${name})\s*$`) },
      { form: 'PREPARE', start: re(String.raw`^PREPARE\s+${name}\s*(?:\([^)]*\)\s*)?AS\b`) },
      { form: 'DEALLOCATE', start: re(String.raw`^DEALLOCATE\s+(?:PREPARE\s+)?(?:ALL|${name})\s*$`) },
      {
        form: 'курсор WITH HOLD',
        start: re(
          String.raw`^DECLARE\s+${name}\s+(?:(?:BINARY|ASENSITIVE|INSENSITIVE|NO\s+SCROLL|SCROLL)\s+)*CURSOR\s+WITH\s+HOLD\b`,
        ),
      },
      { form: 'DISCARD', start: re(String.raw`^DISCARD\s+(?:ALL|PLANS|SEQUENCES|TEMP|TEMPORARY)\s*$`) },
      { form: 'LOAD', start: re(String.raw`^LOAD\s+(?:''|\uE000)\s*$`) },
      {
        form: 'временная таблица без ON COMMIT DROP',
        start: re(String.raw`^CREATE\s+(?:(?:GLOBAL|LOCAL)\s+)?TEMP(?:ORARY)?\s+(?:UNLOGGED\s+)?TABLE\b`),
        unless: re(String.raw`\bON\s+COMMIT\s+DROP\b`),
      },
      {
        form: 'временная последовательность или представление',
        start: re(
          String.raw`^CREATE\s+(?:OR\s+REPLACE\s+)?(?:(?:GLOBAL|LOCAL)\s+)?TEMP(?:ORARY)?\s+(?:RECURSIVE\s+)?(?:SEQUENCE|VIEW)\b`,
        ),
      },
      {
        form: 'объект в pg_temp',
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
        form: 'сессионный advisory-лок',
        pattern: re(String.raw`\bpg_(?:try_)?advisory_(?:un)?lock(?:_shared)?\s*\(`),
      },
      { form: 'pg_advisory_unlock_all', pattern: re(String.raw`\bpg_advisory_unlock_all\s*\(`) },
      { form: 'dblink_connect', pattern: re(String.raw`\bdblink_connect(?:_u)?\s*\(`) },
      {
        form: 'источник репликации сессии',
        pattern: re(String.raw`\bpg_replication_origin_session_(?:setup|reset)\s*\(`),
      },
    ],
    setConfig: {
      form: 'set_config без is_local = true',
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
