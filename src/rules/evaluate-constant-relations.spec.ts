import { fixtureProject } from '../testing/fixture-project';
import { evaluateConstantRelations } from './evaluate-constant-relations';

/** The lesson "the lock window is greater than the task ceiling — and not much greater": the values are read from the code. */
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

  it('greater and not much greater is clean; the values are read from the sources', () => {
    expect(evaluateConstantRelations({ root: project.root }, [relation('LOCK_MS', 2)])).toEqual({
      checked: 1,
      values: { 'src/lock.ts#LOCK_MS': 180_000, 'src/task.ts#TASK_MS': 150_000 },
      violations: [],
    });
  });

  it('not greater is a violation; much greater is a violation of the second assertion; not evaluated is a violation', () => {
    const result = evaluateConstantRelations({ root: project.root }, [
      relation('TIMEOUTS.lock'),
      relation('HUGE_MS', 2),
      relation('DYNAMIC'),
      relation('MISSING'),
    ]);
    expect(result.violations).toEqual([
      'TIMEOUTS.lock > TASK_MS: TIMEOUTS.lock (120000) is not greater than TASK_MS (150000)',
      'HUGE_MS > TASK_MS: HUGE_MS (3660000) is greater than TASK_MS × 2 (300000)',
      'src/lock.ts#DYNAMIC: not evaluated — "Number(process.env.X)" is not evaluated',
      'src/lock.ts#MISSING: not evaluated — MISSING: no constant in src/lock.ts',
    ]);
    expect(result.checked).toBe(2);
  });
});
