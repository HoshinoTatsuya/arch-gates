import type { ArchConfig } from '../types/arch-config.type';
import { checkGateControl } from './check-gate-control';
import { GATE_CONTROLS } from './gate-controls.constant';

/**
 * The verdict of a rule self-check that the factory asserts: the evaluation did not crash,
 * a violation is found on the forbidden fixture, none on the allowed one.
 * A correct rule gives `{ errors: [], redFound: true, green: [] }`.
 */
export function gateControlVerdict(
  control: keyof typeof GATE_CONTROLS,
  judge: (config: ArchConfig) => readonly string[],
): { readonly errors: readonly string[]; readonly redFound: boolean; readonly green: readonly string[] } {
  const fixture = GATE_CONTROLS[control];
  if (fixture === undefined) {
    return { errors: [`no control fixture ${control}`], redFound: false, green: [] };
  }
  const result = checkGateControl(fixture, judge);
  return { errors: result.errors, redFound: result.red.length > 0, green: result.green };
}
