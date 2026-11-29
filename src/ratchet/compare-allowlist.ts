import type { ReasonedAllowlist } from '../types/reasoned-allowlist.type';
import { judgeReasons } from './judge-reasons';
import { LEGACY_REASON } from './normalize-allowlist';

/**
 * Comparison of findings per file with the allowances.
 *  - a violation is a file with more findings than allowed (including one without an entry);
 *  - a stale entry is one that allows more than was found: the finding was removed, while the entry
 *    stayed and will cover the next one;
 *  - an unexplained one is an allowance without a reason or with a reason shorter than
 *    `minReasonLength` (30 by default: "needed", "legacy" are not a reason), with
 *    a placeholder reason or with the same reason as other entries
 *    (`judgeReasons`); a placeholder of the previous format from the frozen baseline is outside
 *    the judgement.
 * `describe(file, items)` builds the violation line: the findings in full, not a number,
 * — the report shows right away what to fix.
 */
export function compareAllowlist<T>(
  found: ReadonlyMap<string, readonly T[]>,
  allowlist: ReasonedAllowlist,
  describe: (file: string, items: readonly T[]) => readonly string[],
  minReasonLength = 30,
): { violations: string[]; stale: string[]; unexplained: string[] } {
  const violations = [...found]
    .filter(([file, items]) => (allowlist[file]?.count ?? 0) < items.length)
    .flatMap(([file, items]) => describe(file, items));
  const stale = Object.entries(allowlist)
    .filter(([file, entry]) => (found.get(file)?.length ?? 0) < entry.count)
    .map(([file, entry]) => `${file}: allowed ${entry.count}, found ${found.get(file)?.length ?? 0}`);
  const verdicts = judgeReasons(
    Object.entries(allowlist).map(([file, entry]) => [file, entry.reason] as const),
    minReasonLength,
    (reason) => reason === LEGACY_REASON,
  );
  const unexplained = Object.keys(allowlist).flatMap((file) => verdicts.get(file) ?? []);
  return { violations, stale, unexplained };
}
