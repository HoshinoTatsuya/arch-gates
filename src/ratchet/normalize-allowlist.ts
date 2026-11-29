import type { ReasonedAllowlist } from '../types/reasoned-allowlist.type';

/**
 * An allowlist in two shapes: `{file: number}` is the previous format of projects (this is how
 * hand-written gates store multi-declaration) and `{file: {count, reason}}`.
 * A numeric entry gets the placeholder reason `<no reason: previous format>`
 * ONLY if it is present in the frozen baseline (`legacyBaseline`: the numeric entries
 * on the day of the switch) with a number not smaller: switching to the library does not require
 * rewriting the lists, but a NEW numeric entry (`"x.ts": 3`) is unexplained.
 * Before 0.10 any numeric entry got the placeholder, and "a reason is named"
 * passed without a reason.
 */
export const LEGACY_REASON = '<no reason: previous format>';

/**
 * An entry of the wrong shape (`null`, a string, `{count: 'x'}`) does not crash the comparison
 * (`entry.count` on `null` is a TypeError, and the gate answered with a stack), but becomes
 * unexplained: the reason is `''`, the number is 0 unless it is a non-negative integer.
 * So the entry goes red in "every allowance names a reason" and does not
 * allow a single finding. An allowlist that is itself not an object is a refusal naming the
 * shape, not "no entries".
 */
export function normalizeAllowlist(
  raw: Readonly<Record<string, number | { count: number; reason: string }>>,
  legacyBaseline: Readonly<Record<string, number>> = {},
): ReasonedAllowlist {
  const shape: unknown = raw;
  if (typeof shape !== 'object' || shape === null || Array.isArray(shape)) {
    throw new Error(`allowlist is not an object {file: entry}: ${JSON.stringify(shape)}`);
  }
  const countOf = (value: unknown): number =>
    typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : 0;
  return Object.fromEntries(
    Object.entries(raw).map(([file, entry]): [string, { count: number; reason: string }] => {
      const value: unknown = entry;
      if (typeof value === 'number') {
        const frozen = legacyBaseline[file];
        const inBaseline = typeof frozen === 'number' && frozen >= countOf(value);
        return [file, { count: countOf(value), reason: inBaseline ? LEGACY_REASON : '' }];
      }
      if (typeof value !== 'object' || value === null) {
        return [file, { count: 0, reason: '' }];
      }
      const record = value as { count?: unknown; reason?: unknown };
      return [
        file,
        { count: countOf(record.count), reason: typeof record.reason === 'string' ? record.reason : '' },
      ];
    }),
  );
}
