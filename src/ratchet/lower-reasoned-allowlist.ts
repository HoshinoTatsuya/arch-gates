import type { ReasonedAllowlist } from '../types/reasoned-allowlist.type';
import { lowerRatchet } from './lower-ratchet';

/**
 * Понижение допущений с причинами: числа — только вниз (`lowerRatchet`),
 * причины сохраняются, записи с нулём уходят. Новых записей команда не вносит.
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
