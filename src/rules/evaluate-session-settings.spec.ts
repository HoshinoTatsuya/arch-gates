import { fixtureProject } from '../testing/fixture-project';
import { evaluateSessionSettings } from './evaluate-session-settings';

/** The lesson "a session SET under a pooler moves to a neighbour": each form — both the forbidden one and the allowed neighbour. */
describe('evaluateSessionSettings: SET without LOCAL in production code', () => {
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
      '-- header; SET in a comment',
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

  it('findings are session forms in TS and .sql; SET LOCAL, UPDATE … SET, set_config(…, true), SET TRANSACTION, ON COMMIT DROP, a comment and a string are not', () => {
    const result = evaluateSessionSettings({ root: project.root }, {});
    expect(result.violations).toEqual([
      'src/db.ts:1: SET without LOCAL: "SET app.tenant_id = 1" — under a pooler it moves to a neighbour',
      'src/db.ts:3: SET without LOCAL: "SET search_path TO ?" — under a pooler it moves to a neighbour',
      'src/db.ts:5: set_config without is_local = true: "SELECT set_config(\'app.tenant\', $1, false)" — under a pooler it moves to a neighbour',
      'src/db.ts:8: SET without LOCAL: "SET SESSION statement_timeout = 0" — under a pooler it moves to a neighbour',
      'src/db.ts:10: SET without LOCAL: "SET ROLE admin" — under a pooler it moves to a neighbour',
      'src/db/migrations/0001_init.sql:4: SET without LOCAL: "SET search_path = app" — under a pooler it moves to a neighbour',
      'src/db/migrations/0001_init.sql:7: LISTEN/UNLISTEN: "LISTEN jobs" — under a pooler it moves to a neighbour',
    ]);
  });

  it('the sample is TypeScript sources and .sql files of production code (specs and other files are not)', () => {
    expect(evaluateSessionSettings({ root: project.root }, {}).sampleSize).toBe(3);
  });

  it('an allowance with a reason covers the file; a short one is unexplained', () => {
    const allowed = evaluateSessionSettings(
      { root: project.root },
      {
        'src/db.ts': { count: 5, reason: 'a dedicated connection bypassing the pooler for service tasks' },
        'src/db/migrations/0001_init.sql': {
          count: 2,
          reason: 'migrations go through a direct connection bypassing the pooler',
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
          'src/db.ts': { count: 5, reason: 'needed' },
          'src/db/migrations/0001_init.sql': {
            count: 2,
            reason: 'migrations go through a direct connection bypassing the pooler',
          },
        },
      ).unexplained,
    ).toEqual(['src/db.ts']);
  });
});
