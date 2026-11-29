import type { ParsedJestArgs } from '../../types/parsed-jest-args.type';

/**
 * The number of workers of a call: `null` means there is no flag (the configuration sets the workers),
 * `NaN` means the value is not an integer (a percentage, a substitution, empty). With several
 * `--maxWorkers` the largest one counts: the rule does not guess which one jest takes.
 * `--runInBand`/`-i` is one process.
 */
export const workersOf = (parsed: ParsedJestArgs): number | null => {
  const values = parsed.values.maxWorkers ?? [];
  const inBand = (parsed.values.runInBand ?? []).some((value) => value === 'true');
  if (values.length === 0) {
    return inBand ? 1 : null;
  }
  const numbers = values.map((value) => (value !== null && /^\d+$/.test(value) ? Number(value) : Number.NaN));
  return numbers.some((value) => Number.isNaN(value)) ? Number.NaN : Math.max(...numbers);
};
