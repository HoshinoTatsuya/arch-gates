import { fixtureProject } from '../testing/fixture-project';
import { evaluateSessionSettings } from './evaluate-session-settings';

/** Урок «сессионный SET под пулером уезжает соседу»: каждая форма — и запрещённая, и разрешённая соседняя. */
describe('evaluateSessionSettings: SET без LOCAL в рабочем коде', () => {
  const project = fixtureProject({
    'src/db.ts': [
      "export const a = 'SET app.tenant_id = 1';",
      "export const b = 'SET LOCAL app.tenant_id = 1';",
      'export const c = (id: string) => sql`SET search_path TO ${id}`;',
      "export const d = 'UPDATE t SET a = 1';",
      "export const e = 'SELECT set_config(\\'app.tenant\\', $1, false)';",
      "export const f = 'SELECT set_config(\\'app.tenant\\', $1, true)';",
      "export const g = 'SET TRANSACTION ISOLATION LEVEL SERIALIZABLE; SET CONSTRAINTS ALL DEFERRED';",
      "export const h = 'BEGIN; SET SESSION statement_timeout = 0';",
      'declare const sql: (parts: TemplateStringsArray, ...values: unknown[]) => string;',
      "export const i = 'SET ROLE admin';",
      "export const j = 'SET LOCAL statement_timeout TO 0; SET LOCAL ROLE reader';",
    ].join('\n'),
    'src/db.spec.ts': "export const s = 'SET app.x = 1';\n",
    'src/db/migrations/0001_init.sql': [
      '-- шапка; SET в комментарии',
      'SELECT 1;',
      '',
      'SET search_path = app;',
      'CREATE TEMP TABLE t (id int) ON COMMIT DROP;',
      "COMMENT ON TABLE x IS 'LISTEN y';",
      'LISTEN jobs;',
    ].join('\n'),
    'src/db/migrations/0002_clean.SQL': 'SET LOCAL lock_timeout = 1000;\n',
    'src/readme.md': 'SET app.x = 1\n',
  });
  afterAll(() => project.cleanup());

  it('находки — сессионные формы в TS и .sql; SET LOCAL, UPDATE … SET, set_config(…, true), SET TRANSACTION, ON COMMIT DROP, комментарий и строка — нет', () => {
    const result = evaluateSessionSettings({ root: project.root }, {});
    expect(result.violations).toEqual([
      'src/db.ts:1: SET без LOCAL: «SET app.tenant_id = 1» — под пулером уезжает соседу',
      'src/db.ts:3: SET без LOCAL: «SET search_path TO ?» — под пулером уезжает соседу',
      "src/db.ts:5: set_config без is_local = true: «SELECT set_config('app.tenant', $1, false)» — под пулером уезжает соседу",
      'src/db.ts:8: SET без LOCAL: «SET SESSION statement_timeout = 0» — под пулером уезжает соседу',
      'src/db.ts:10: SET без LOCAL: «SET ROLE admin» — под пулером уезжает соседу',
      'src/db/migrations/0001_init.sql:4: SET без LOCAL: «SET search_path = app» — под пулером уезжает соседу',
      'src/db/migrations/0001_init.sql:7: LISTEN/UNLISTEN: «LISTEN jobs» — под пулером уезжает соседу',
    ]);
  });

  it('выборка — исходники TypeScript и файлы .sql рабочего кода (спеки и прочие файлы — нет)', () => {
    expect(evaluateSessionSettings({ root: project.root }, {}).sampleSize).toBe(3);
  });

  it('допущение с причиной покрывает файл; короткое — необъяснённое', () => {
    const allowed = evaluateSessionSettings(
      { root: project.root },
      {
        'src/db.ts': { count: 5, reason: 'выделенное соединение мимо пулера для служебных задач' },
        'src/db/migrations/0001_init.sql': {
          count: 2,
          reason: 'миграции идут прямым соединением мимо пулера',
        },
      },
    );
    expect({ violations: allowed.violations, unexplained: allowed.unexplained }).toEqual({
      violations: [],
      unexplained: [],
    });
    expect(
      evaluateSessionSettings(
        { root: project.root },
        {
          'src/db.ts': { count: 5, reason: 'надо' },
          'src/db/migrations/0001_init.sql': {
            count: 2,
            reason: 'миграции идут прямым соединением мимо пулера',
          },
        },
      ).unexplained,
    ).toEqual(['src/db.ts']);
  });
});
