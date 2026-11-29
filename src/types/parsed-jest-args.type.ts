/**
 * The arguments of a jest call, read the way jest-cli's yargs reads them.
 * `null` is a word with a substitution (`"$F"`): the value is known only at
 * execution. `values` are by the canonical flag name (`maxWorkers`, not
 * `-w`/`--max-workers`); a flag without a value has `'true'`/`'false'`.
 * `problems` is what was not parsed: an unknown flag, a flag without a value,
 * a cluster of short flags with an unknown letter.
 */
export interface ParsedJestArgs {
  readonly positional: ReadonlyArray<string | null>;
  readonly values: Readonly<Record<string, ReadonlyArray<string | null>>>;
  readonly problems: readonly string[];
}
