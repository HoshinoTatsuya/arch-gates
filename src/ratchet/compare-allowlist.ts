import type { ReasonedAllowlist } from '../types/reasoned-allowlist.type';
import { judgeReasons } from './judge-reasons';
import { LEGACY_REASON } from './normalize-allowlist';

/**
 * Сверка находок по файлам с допущениями.
 *  - нарушение — файл, где находок больше допущенного (в том числе без записи);
 *  - устаревшая запись — допущено больше, чем найдено: находку убрали, а запись
 *    осталась и прикроет следующую;
 *  - необъяснённая — допущение без причины или с причиной короче
 *    `minReasonLength` (по умолчанию 30: «надо», «legacy» — не причина), с
 *    причиной-заглушкой или с той же причиной, что у других записей
 *    (`judgeReasons`); заглушка прежнего формата из замороженной базы — вне
 *    суда.
 * `describe(file, items)` строит строку нарушения: находки целиком, а не число,
 * — из отчёта сразу видно, что чинить.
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
    .map(([file, entry]) => `${file}: допущено ${entry.count}, найдено ${found.get(file)?.length ?? 0}`);
  const verdicts = judgeReasons(
    Object.entries(allowlist).map(([file, entry]) => [file, entry.reason] as const),
    minReasonLength,
    (reason) => reason === LEGACY_REASON,
  );
  const unexplained = Object.keys(allowlist).flatMap((file) => verdicts.get(file) ?? []);
  return { violations, stale, unexplained };
}
