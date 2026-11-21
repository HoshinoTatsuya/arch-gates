import { deepFreeze } from '../deep-freeze';

/**
 * Контрольные проекты правил: `red` — запрещённое (правило ОБЯЗАНО найти
 * нарушение), `green` — разрешённая соседняя форма той же грамматики (правило
 * обязано промолчать). Фабрика правила гоняет обе фикстуры через ту же
 * функцию оценки, что и дерево проекта (`checkGateControl`): гейт, который ни
 * разу не видели красным, — не гейт, и держать это дисциплиной автора нельзя.
 * Файл — путь от корня фикстуры, `null` — пустой каталог.
 */
export const GATE_CONTROLS: Readonly<
  Record<
    string,
    {
      readonly red: Readonly<Record<string, string | null>>;
      readonly green: Readonly<Record<string, string | null>>;
    }
  >
> = {
  testsRunInGroups: {
    red: {
      'package.json': JSON.stringify({
        scripts: { t: "sh -c 'jest --maxWorkers=16'" },
        jest: { maxWorkers: 2 },
      }),
    },
    green: {
      'package.json': JSON.stringify({ scripts: { t: 'jest-groups -- jest' }, jest: { maxWorkers: 2 } }),
    },
  },
  oneDeclarationPerFile: {
    red: { 'src/a.ts': 'export const a = 1;\nexport const b = 2;\n' },
    green: { 'src/a.ts': 'export const a = 1;\n' },
  },
  specsDoNotTimeWithWallClock: {
    red: { 'src/a.spec.ts': 'const started = Date.now();\nexport const elapsed = Date.now() - started;\n' },
    green: { 'src/a.spec.ts': 'export const at = Date.now() + 1_000;\n' },
  },
  noEmptyDirectories: {
    red: { 'src/a.ts': 'export {};\n', 'src/empty': null },
    green: { 'src/a.ts': 'export {};\n', 'src/full/b.ts': 'export {};\n' },
  },
  typeCheckNotSuppressed: {
    red: {
      'tsconfig.json': JSON.stringify({ include: ['src'], exclude: ['src/legacy'] }),
      // Директива собрана из частей: целиком она была бы находкой гейта в самом пакете.
      'src/a.ts': `${['// @ts', 'ignore'].join('-')}\nexport const a: number = 1;\n`,
      'src/legacy/b.ts': 'export {};\n',
    },
    green: {
      'tsconfig.json': JSON.stringify({ include: ['src'] }),
      'src/a.ts': 'export const a: number = 1;\n',
    },
  },
  sessionSettingsUnderPooler: {
    red: {
      'src/db.ts': "export const q = 'SET app.tenant_id = 1';\n",
      'src/db/0001.sql': 'SELECT pg_advisory_lock(1);\n',
    },
    green: {
      'src/db.ts': [
        "export const q = 'SET LOCAL app.tenant_id = 1; UPDATE t SET a = 1';",
        'export const r = "SELECT set_config(\'app.t\', $1, true), pg_advisory_xact_lock(1)";',
        "export const p = 'Reset password';",
      ].join('\n'),
      'src/db/0001.sql': 'CREATE TEMP TABLE t (id int) ON COMMIT DROP;\n',
    },
  },
  orphanSnapshots: {
    red: { 'src/__snapshots__/gone.spec.ts.snap': 'exports[`x 1`] = `1`;\n' },
    green: { 'src/__snapshots__/kept.spec.ts.snap': 'exports[`x 1`] = `1`;\n', 'src/kept.spec.ts': '' },
  },
  podRequirements: {
    red: {
      'rendered.yaml': JSON.stringify({
        kind: 'Pod',
        metadata: { name: 'p' },
        spec: { containers: [{ name: 'c' }] },
      }),
    },
    green: {
      'rendered.yaml': JSON.stringify({
        kind: 'Pod',
        metadata: { name: 'p' },
        spec: {
          securityContext: { runAsNonRoot: true, seccompProfile: { type: 'RuntimeDefault' } },
          containers: [
            {
              name: 'c',
              securityContext: { allowPrivilegeEscalation: false, capabilities: { drop: ['ALL'] } },
              resources: { requests: { cpu: '10m', memory: '64Mi' }, limits: { memory: '64Mi' } },
            },
          ],
        },
      }),
    },
  },
  envInArtifacts: {
    red: {
      'src/env.ts': "export const REQUIRED = ['A_URL', 'B_KEY'] as const;\n",
      '.env.example': 'A_URL=\n',
    },
    green: {
      'src/env.ts': "export const REQUIRED = ['A_URL', 'B_KEY'] as const;\n",
      '.env.example': 'A_URL=\nB_KEY=\n',
    },
  },
  constantRelations: {
    red: {
      'src/lock.ts': 'export const LOCK_MS = 60_000;\n',
      'src/task.ts': 'export const TASK_MS = 2 * 60_000;\n',
    },
    green: {
      'src/lock.ts': 'export const LOCK_MS = 3 * 60_000;\n',
      'src/task.ts': 'export const TASK_MS = 2 * 60_000;\n',
    },
  },
  alertRules: {
    red: {
      'src/metrics.ts': "export const c = new Counter({ name: 'jobs_failed_total', help: 'x' });\n",
      'rules.yml': JSON.stringify({ groups: [{ name: 'g', rules: [{ alert: 'A', expr: 'up == 0' }] }] }),
    },
    green: {
      'src/metrics.ts': "export const c = new Counter({ name: 'jobs_failed_total', help: 'x' });\n",
      'rules.yml': JSON.stringify({
        groups: [{ name: 'g', rules: [{ alert: 'A', expr: 'rate(jobs_failed_total[5m]) > 0' }] }],
      }),
    },
  },
};

deepFreeze(GATE_CONTROLS);
