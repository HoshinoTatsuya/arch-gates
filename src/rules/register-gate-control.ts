import { expect, it } from '@jest/globals';

import { gateControlVerdict } from '../self-check/gate-control-verdict';
import type { GATE_CONTROLS } from '../self-check/gate-controls.constant';
import type { ArchConfig } from '../types/arch-config.type';

/**
 * Самопроверка правила в спеке проекта: контрольные фикстуры (GATE_CONTROLS)
 * судятся той же функцией оценки — запрещённая обязана дать нарушение,
 * разрешённая — ни одного. Правило, которое сломалось и молчит, краснеет здесь,
 * даже если дерево проекта чистое.
 */
export const registerGateControl = (
  control: keyof typeof GATE_CONTROLS,
  judge: (config: ArchConfig) => readonly string[],
): void => {
  it('контроль: правило находит запрещённое и молчит на разрешённом', () => {
    expect(gateControlVerdict(control, judge)).toEqual({ errors: [], redFound: true, green: [] });
  });
};
