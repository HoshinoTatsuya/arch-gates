import type { GateRun } from '../types/gate-run.type';
import { violationLocation } from './violation-location';

/**
 * Violations only in changed files (`changedFiles`) — for a hook
 * that checks an edit rather than the whole tree. A violation without a file path stays:
 * its place cannot be determined, and dropping it would mean keeping silent.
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
