/**
 * Double-quoted identifiers in SQL code without strings (the `masked` of the parse):
 * a simple one (`"set_config"`, `"pg_advisory_lock"`) loses its quotes, it is the same
 * name for the server; others become `_`. A double quote in `masked` occurs only in an
 * identifier: the content of strings has already been taken out.
 */
export function unquoteSqlIdentifiers(code: string): string {
  return code.replace(/"((?:[^"]|"")*)"/g, (_quoted, inner: string) =>
    /^[\p{L}_][\p{L}\p{N}_$]*$/u.test(inner) ? inner : '_',
  );
}
