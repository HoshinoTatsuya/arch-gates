import { createRequire } from 'node:module';

import * as api from '../index';
import { gateControlJudges } from '../testing/gate-control-judges';
import { checkGateControl } from './check-gate-control';
import { gateControlVerdict } from './gate-control-verdict';
import { GATE_CONTROLS } from './gate-controls.constant';

const { load } = createRequire(__filename)('js-yaml') as { load: (text: string) => unknown };

/** The same evaluation functions that the rule factories run on the control projects. */
const JUDGES = gateControlJudges(api, load);

describe('self-check of rules on control projects', () => {
  it('every rule with a control has a judge, and vice versa', () => {
    expect(Object.keys(JUDGES).sort()).toEqual(Object.keys(GATE_CONTROLS).sort());
    expect(Object.keys(GATE_CONTROLS).length).toBeGreaterThanOrEqual(11);
  });

  it.each(Object.keys(GATE_CONTROLS))('%s: the forbidden is found, the allowed is clean', (name) => {
    const judge = JUDGES[name];
    expect(judge === undefined ? null : gateControlVerdict(name, judge)).toEqual({
      errors: [],
      redFound: true,
      green: [],
    });
  });

  it('the factory verdict: a silent rule gives redFound false, a shouting one a non-empty green, no fixture is an error', () => {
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
    expect(gateControlVerdict('no-such', () => ['x'])).toEqual({
      errors: ['no control fixture no-such'],
      redFound: false,
      green: [],
    });
  });

  it('a broken rule does not pass the control: a silent one is red, a shouting one too, a crashing one is an error', () => {
    const control = GATE_CONTROLS.orphanSnapshots;
    expect(control).toBeDefined();
    if (control === undefined) {
      return;
    }
    expect(checkGateControl(control, () => []).red).toEqual([]);
    expect(checkGateControl(control, () => ['x']).green).toEqual(['x']);
    expect(
      checkGateControl(control, () => {
        throw new Error('broken');
      }).errors,
    ).toEqual(['forbidden: evaluation failed — broken', 'allowed: evaluation failed — broken']);
  });
});
