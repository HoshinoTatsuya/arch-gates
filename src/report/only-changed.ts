import type { GateRun } from '../types/gate-run.type';
import { violationLocation } from './violation-location';

/**
 * Нарушения только в изменённых файлах (`changedFiles`) — для хука,
 * проверяющего правку, а не всё дерево. Нарушение без пути к файлу остаётся:
 * его место не определить, и выбросить его значило бы промолчать.
 */
export function onlyChanged(runs: readonly GateRun[], changed: readonly string[]): GateRun[] {
  const files = new Set(changed);
  return runs.map((run) => ({
    rule: run.rule,
    violations: run.violations.filter((violation) => {
      const { file } = violationLocation(violation);
      return file === null || files.has(file);
    }),
  }));
}
