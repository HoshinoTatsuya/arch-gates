import { judgeReasons } from './judge-reasons';

/** Вердикты `judgeReasons` для допущений `{ключ: причина}` — в порядке записей. */
export function orderedVerdicts(
  reasons: Readonly<Record<string, unknown>>,
  minReasonLength: number,
): string[] {
  const verdicts = judgeReasons(Object.entries(reasons), minReasonLength);
  return Object.keys(reasons).flatMap((key) => verdicts.get(key) ?? []);
}
