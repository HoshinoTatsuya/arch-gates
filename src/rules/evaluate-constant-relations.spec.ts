import { fixtureProject } from '../testing/fixture-project';
import { evaluateConstantRelations } from './evaluate-constant-relations';

/** Урок «окно лока больше потолка задачи — и не намного больше»: значения читаются из кода. */
describe('evaluateConstantRelations', () => {
  const project = fixtureProject({
    'src/lock.ts': [
      'const MINUTE = 60_000;',
      'export const LOCK_MS = 3 * MINUTE;',
      'export const HUGE_MS = 61 * MINUTE;',
      'export const TIMEOUTS = { lock: (2 * MINUTE) as number } as const;',
      'export const DYNAMIC = Number(process.env.X);',
    ].join('\n'),
    'src/task.ts': 'export const TASK_MS = 2 * 60_000 + 30 * 1000;\n',
  });
  afterAll(() => project.cleanup());
  const relation = (greater: string, maxRatio?: number) => ({
    name: `${greater} > TASK_MS`,
    greater: { file: 'src/lock.ts', name: greater },
    lesser: { file: 'src/task.ts', name: 'TASK_MS' },
    ...(maxRatio === undefined ? {} : { maxRatio }),
  });

  it('больше и не намного больше — чисто; значения прочитаны из исходников', () => {
    expect(evaluateConstantRelations({ root: project.root }, [relation('LOCK_MS', 2)])).toEqual({
      checked: 1,
      values: { 'src/lock.ts#LOCK_MS': 180_000, 'src/task.ts#TASK_MS': 150_000 },
      violations: [],
    });
  });

  it('не больше — нарушение; много больше — нарушение второго утверждения; не вычислено — нарушение', () => {
    const result = evaluateConstantRelations({ root: project.root }, [
      relation('TIMEOUTS.lock'),
      relation('HUGE_MS', 2),
      relation('DYNAMIC'),
      relation('MISSING'),
    ]);
    expect(result.violations).toEqual([
      'TIMEOUTS.lock > TASK_MS: TIMEOUTS.lock (120000) не больше TASK_MS (150000)',
      'HUGE_MS > TASK_MS: HUGE_MS (3660000) больше TASK_MS × 2 (300000)',
      'src/lock.ts#DYNAMIC: не вычислено — «Number(process.env.X)» не вычисляется',
      'src/lock.ts#MISSING: не вычислено — MISSING: константы в src/lock.ts нет',
    ]);
    expect(result.checked).toBe(2);
  });
});
