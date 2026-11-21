/**
 * Аргументы вызова jest, прочитанные так, как их читает yargs jest-cli.
 * `null` — слово с подстановкой (`"$F"`): значение известно только при
 * исполнении. `values` — по каноническому имени ключа (`maxWorkers`, а не
 * `-w`/`--max-workers`); у ключа без значения — `'true'`/`'false'`.
 * `problems` — то, что не разобрано: неизвестный ключ, ключ без значения,
 * склейка коротких ключей с незнакомой буквой.
 */
export interface ParsedJestArgs {
  readonly positional: ReadonlyArray<string | null>;
  readonly values: Readonly<Record<string, ReadonlyArray<string | null>>>;
  readonly problems: readonly string[];
}
