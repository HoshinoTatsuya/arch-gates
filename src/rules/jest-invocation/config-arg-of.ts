import type { ParsedJestArgs } from '../../types/parsed-jest-args.type';

/** The value of `--config`/`-c` of a call: a string, `null` for a substitution, `undefined` when there is no flag. */
export const configArgOf = (parsed: ParsedJestArgs): string | null | undefined => {
  const values = parsed.values.config ?? [];
  return values.length === 0 ? undefined : (values[values.length - 1] ?? null);
};
