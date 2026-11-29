import type { ReasonedAllowlist } from '../types/reasoned-allowlist.type';
import { lowerRatchet } from './lower-ratchet';

/**
 * Lowering of allowances with reasons: numbers only go down (`lowerRatchet`),
 * reasons are kept, entries with zero go away. The command does not add new entries.
 */
export function lowerReasonedAllowlist(
  allowlist: ReasonedAllowlist,
  actual: Readonly<Record<string, number>>,
): Record<string, { count: number; reason: string }> {
  const lowered = lowerRatchet(
    Object.fromEntries(Object.entries(allowlist).map(([file, entry]) => [file, entry.count])),
    actual,
  );
  return Object.fromEntries(
    Object.entries(lowered)
      .filter(([, count]) => count > 0)
      .map(([file, count]) => [file, { count, reason: allowlist[file]?.reason ?? '' }]),
  );
}
