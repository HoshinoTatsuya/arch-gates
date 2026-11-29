import { expect, it } from '@jest/globals';

import { gateControlVerdict } from '../self-check/gate-control-verdict';
import type { GATE_CONTROLS } from '../self-check/gate-controls.constant';
import type { ArchConfig } from '../types/arch-config.type';

/**
 * Self-check of a rule in the project's spec: the control fixtures (GATE_CONTROLS)
 * are judged by the same evaluation function — the forbidden one must give a violation,
 * the allowed one none. A rule that broke and is silent goes red here,
 * even if the project tree is clean.
 */
export const registerGateControl = (
  control: keyof typeof GATE_CONTROLS,
  judge: (config: ArchConfig) => readonly string[],
): void => {
  it('control: the rule finds the forbidden and is silent on the allowed', () => {
    expect(gateControlVerdict(control, judge)).toEqual({ errors: [], redFound: true, green: [] });
  });
};
