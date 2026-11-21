import { createRequire } from 'node:module';

import * as api from '../index';
import { gateControlJudges } from '../testing/gate-control-judges';
import { checkGateControl } from './check-gate-control';
import { gateControlVerdict } from './gate-control-verdict';
import { GATE_CONTROLS } from './gate-controls.constant';

const { load } = createRequire(__filename)('js-yaml') as { load: (text: string) => unknown };

/** Те же функции оценки, что гоняют фабрики правил на контрольных проектах. */
const JUDGES = gateControlJudges(api, load);

describe('самопроверка правил на контрольных проектах', () => {
  it('у каждого правила с контролем есть судья, и наоборот', () => {
    expect(Object.keys(JUDGES).sort()).toEqual(Object.keys(GATE_CONTROLS).sort());
    expect(Object.keys(GATE_CONTROLS).length).toBeGreaterThanOrEqual(11);
  });

  it.each(Object.keys(GATE_CONTROLS))('%s: запрещённое найдено, разрешённое — чисто', (name) => {
    const judge = JUDGES[name];
    expect(judge === undefined ? null : gateControlVerdict(name, judge)).toEqual({
      errors: [],
      redFound: true,
      green: [],
    });
  });

  it('вердикт фабрики: молчащее правило — redFound false, кричащее — green не пуст, нет фикстуры — ошибка', () => {
    expect(gateControlVerdict('orphanSnapshots', () => [])).toEqual({
      errors: [],
      redFound: false,
      green: [],
    });
    expect(gateControlVerdict('orphanSnapshots', () => ['x'])).toEqual({
      errors: [],
      redFound: true,
      green: ['x'],
    });
    expect(gateControlVerdict('нет-такого', () => ['x'])).toEqual({
      errors: ['контрольной фикстуры нет-такого нет'],
      redFound: false,
      green: [],
    });
  });

  it('сломанное правило контроль не проходит: молчащее — красное, кричащее — тоже, упавшее — ошибка', () => {
    const control = GATE_CONTROLS.orphanSnapshots;
    expect(control).toBeDefined();
    if (control === undefined) {
      return;
    }
    expect(checkGateControl(control, () => []).red).toEqual([]);
    expect(checkGateControl(control, () => ['x']).green).toEqual(['x']);
    expect(
      checkGateControl(control, () => {
        throw new Error('сломано');
      }).errors,
    ).toEqual(['запрещённая: оценка упала — сломано', 'разрешённая: оценка упала — сломано']);
  });
});
