import { deepFreeze } from '../deep-freeze';

/**
 * Control projects of the rules: `red` is the forbidden case (the rule MUST find a
 * violation), `green` is the allowed neighbouring form of the same grammar (the rule
 * must stay silent). The rule factory runs both fixtures through the same
 * evaluation function as the project tree (`checkGateControl`): a gate that was never
 * seen red is not a gate, and keeping this by the author's discipline is not possible.
 * A file is a path from the fixture root, `null` is an empty directory.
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
      // The directive is assembled from parts: as a whole it would be a finding of the gate in the package itself.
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
  noForbiddenScripts: {
    // The Cyrillic text (U+043F U+0440 U+0438 U+0432 U+0435 U+0442, "privet") is built from code
    // points: as a literal it would be a finding of the gate in the package itself. The judge
    // forbids Cyrillic and allows README.ru.md; the fixture is made its own git work tree.
    red: {
      'README.ru.md': `# ${String.fromCodePoint(0x43f, 0x440, 0x438, 0x432, 0x435, 0x442)}\n`,
      'src/a.ts': `export const greeting = '${String.fromCodePoint(0x43f, 0x440, 0x438, 0x432, 0x435, 0x442)}';\n`,
    },
    green: {
      'README.ru.md': `# ${String.fromCodePoint(0x43f, 0x440, 0x438, 0x432, 0x435, 0x442)}\n`,
      'src/a.ts': "export const greeting = 'hello';\n",
    },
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
