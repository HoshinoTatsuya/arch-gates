/**
 * Идентификаторы в двойных кавычках в коде SQL без строк (`masked` разбора):
 * простой (`"set_config"`, `"pg_advisory_lock"`) — без кавычек, это то же
 * имя для сервера; прочие — `_`. Двойная кавычка в `masked` бывает только у
 * идентификатора: содержимое строк уже вынуто.
 */
export function unquoteSqlIdentifiers(code: string): string {
  return code.replace(/"((?:[^"]|"")*)"/g, (_quoted, inner: string) =>
    /^[\p{L}_][\p{L}\p{N}_$]*$/u.test(inner) ? inner : '_',
  );
}
