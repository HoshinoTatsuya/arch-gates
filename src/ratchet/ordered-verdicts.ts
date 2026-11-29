import { judgeReasons } from './judge-reasons';

/** `judgeReasons` verdicts for allowances `{key: reason}` — in entry order. */
export function orderedVerdicts(
  reasons: Readonly<Record<string, unknown>>,
  minReasonLength: number,
): string[] {
  const verdicts = judgeReasons(Object.entries(reasons), minReasonLength);
  return Object.keys(reasons).flatMap((key) => verdicts.get(key) ?? []);
}
