import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { fixtureProject } from '../testing/fixture-project';

/**
 * The rule factories are a thin wrapper over evaluate*: they register describe/it in
 * the PROJECT's spec. The built package (dist) is checked with real jest on
 * a fixture project: this shows that a green tree passes, that each
 * violation really fails its check, and that ARCH_UPDATE=1 only lowers.
 */
const DIST_RULES = join(__dirname, '..', '..', 'dist', 'rules', 'rules.js');
const JEST = join(__dirname, '..', '..', 'node_modules', '.bin', 'jest');
if (!existsSync(DIST_RULES)) {
  throw new Error(`no ${DIST_RULES}: run pnpm run build first`);
}

const GATES_SPEC = `
const { rules } = require(${JSON.stringify(DIST_RULES)});
const config = { root: ${'__ROOT__'}, ratchetFormatter: 'none' };
rules.oneDeclarationPerFile(config, {
  allowlist: 'allow/multi.json',
  minSample: Number(process.env.MIN_SAMPLE ?? 1),
  ...(process.env.BASELINE === undefined ? {} : { legacyBaseline: process.env.BASELINE }),
});
rules.specsDoNotTimeWithWallClock(config, { allowlist: 'allow/clock.json', minSample: 0 });
rules.noEmptyDirectories(config, { minVisited: 0 });
rules.typeCheckNotSuppressed(config, { tsconfigs: { 'tsconfig.json': 0 } });
`;

/** The directive is assembled from parts: otherwise the formatter would rewrite it in the spec source. */
const IGNORE = ['@ts', 'ignore'].join('-');
const TSCONFIG = JSON.stringify({ include: ['src'] });

interface Outcome {
  readonly status: number | null;
  readonly failed: string[];
  readonly passed: number;
}

/** The library directory: its drizzle-orm (devDependency) is for the migrations fixture. */
const LIBRARY_ROOT = join(__dirname, '..', '..');

/** The destructive DDL gate: paths from the root, drizzle-orm of the library (an absolute path). */
const MIGRATIONS_SPEC = `
const { rules } = require(${JSON.stringify(DIST_RULES)});
rules.destructiveMigrations({ root: ${'__ROOT__'} }, {
  migrationsFolder: 'db/migrations',
  allowlist: 'allow/ddl.json',
  drizzleFrom: ${JSON.stringify(LIBRARY_ROOT)},
  minMigrations: 0,
  minStatements: 1,
});
`;

const runGates = (root: string, env: Record<string, string> = {}, spec: string = GATES_SPEC): Outcome => {
  writeFileSync(join(root, 'gates.spec.js'), spec.replace('__ROOT__', JSON.stringify(root)));
  const report = join(root, 'report.json');
  const jestConfig = join(root, 'jest.config.json');
  writeFileSync(
    jestConfig,
    JSON.stringify({ rootDir: root, testMatch: ['**/gates.spec.js'], testEnvironment: 'node' }),
  );
  const result = spawnSync(
    JEST,
    ['--config', jestConfig, '--ci', '--maxWorkers=1', '--json', `--outputFile=${report}`],
    {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, ARCH_UPDATE: '', ...env },
    },
  );
  if (!existsSync(report)) {
    throw new Error(
      `the nested jest did not write a report (code ${result.status}): ${result.stderr.slice(-2000)}`,
    );
  }
  const parsed = JSON.parse(readFileSync(report, 'utf8')) as {
    numPassedTests: number;
    testResults: Array<{ assertionResults: Array<{ status: string; title: string }> }>;
  };
  return {
    status: result.status,
    passed: parsed.numPassedTests,
    failed: parsed.testResults.flatMap((suite) =>
      suite.assertionResults.filter((test) => test.status === 'failed').map((test) => test.title),
    ),
  };
};

describe('rules: the jest wrapper on a fixture project', () => {
  const projects: Array<{ cleanup(): void }> = [];
  afterAll(() => {
    for (const project of projects) {
      project.cleanup();
    }
  });
  const make = (files: Record<string, string | null>) => {
    const project = fixtureProject(files);
    projects.push(project);
    return project.root;
  };

  it('a clean tree — all checks are green', () => {
    const root = make({
      'src/a.ts': 'export const a = 1;\n',
      'src/b.ts': 'export class B {}\n',
      'src/b.spec.ts': "it('b', () => expect(new Date(0).getTime()).toBe(0));\n",
      'tsconfig.json': TSCONFIG,
      'allow/multi.json': '{}',
      'allow/clock.json': '{}',
    });
    const outcome = runGates(root);
    expect(outcome.failed).toEqual([]);
    expect(outcome.status).toBe(0);
    // 5 + 5 + 3 + 5 checks (one each is the rule control) — the sample of checks did not degenerate.
    expect(outcome.passed).toBe(18);
  });

  it('each violation fails ITS OWN check', () => {
    const root = make({
      'src/a.ts': 'export const a = 1;\nexport const b = 2;\n',
      'src/gone.ts': 'export const g = 1;\n',
      'src/t.spec.ts': "const s = Date.now();\nit('x', () => { if (Date.now() - s > 5) throw 1; });\n",
      'src/hollow/inner': null,
      'src/suppressed.ts': `// ${IGNORE}\nexport const s = 1;\n`,
      'tsconfig.json': TSCONFIG,
      'allow/multi.json': JSON.stringify({ 'src/gone.ts': 2 }),
      'allow/clock.json': JSON.stringify({ 'src/t.spec.ts': { count: 1, reason: '' } }),
    });
    const outcome = runGates(root);
    expect(outcome.status).toBe(1);
    expect(outcome.failed.sort()).toEqual(
      [
        'no violations outside the allowance list',
        'the allowance list contains no stale entries',
        // A numeric entry without a frozen baseline and an empty reason of the clock rule.
        'every allowance names a reason',
        'every allowance names a reason',
        'there is not a single empty directory',
        'no checked file contains the ts-nocheck and ts-ignore suppression directives',
      ].sort(),
    );
  });

  it('an allowlist that does not exist is a refusal of the suite, not an empty list', () => {
    // Everything else in the fixture is correct: the only reason for the refusal is the missing file.
    const root = make({
      'src/a.ts': 'export const a = 1;\n',
      'src/b.ts': 'export const b = 1;\n',
      'src/a.spec.ts': "it('a', () => expect(1).toBe(1));\n",
      'allow/clock.json': '{}',
      'tsconfig.json': TSCONFIG,
    });
    const outcome = runGates(root);
    expect(outcome.status).toBe(1);
    // The suite did not build: a silent empty list would give green checks.
    expect(outcome.passed).toBe(0);
  });

  it('a sample below the threshold — "did not degenerate" goes red, the rest is green', () => {
    const root = make({
      'src/a.ts': 'export const a = 1;\n',
      'src/a.spec.ts': "it('a', () => expect(1).toBe(1));\n",
      'allow/multi.json': '{}',
      'allow/clock.json': '{}',
      'tsconfig.json': TSCONFIG,
    });
    const outcome = runGates(root, { MIN_SAMPLE: '5' });
    expect(outcome.failed).toEqual(['the sample did not degenerate']);
  });

  it('ARCH_UPDATE=1 only lowers: the stale goes away, a new offender is not added', () => {
    const root = make({
      'src/a.ts': 'export const a = 1;\nexport const b = 2;\n',
      'src/c.ts': 'export const c = 1;\nexport const d = 2;\nexport const e = 3;\n',
      'allow/multi.json': JSON.stringify({ 'src/a.ts': 5, 'src/gone.ts': 3 }),
      'allow/clock.json': '{}',
      'tsconfig.json': TSCONFIG,
    });
    runGates(root, { ARCH_UPDATE: '1' });
    expect(JSON.parse(readFileSync(join(root, 'allow/multi.json'), 'utf8'))).toEqual({ 'src/a.ts': 2 });
  });

  /**
   * Audit 15.11.2026: a numeric entry of the previous format only from the
   * frozen baseline; a new one (`src/c.ts`) is unexplained. ARCH_UPDATE=1
   * lowers the baseline too.
   */
  it('a numeric entry only from the frozen baseline; ARCH_UPDATE=1 lowers the baseline too', () => {
    const files = {
      'src/a.ts': 'export const a = 1;\nexport const b = 2;\n',
      'src/c.ts': 'export const c = 1;\nexport const d = 2;\n',
      'src/a.spec.ts': "it('a', () => expect(1).toBe(1));\n",
      'allow/clock.json': '{}',
      'allow/legacy.json': JSON.stringify({ 'src/a.ts': 3, 'src/gone.ts': 1 }),
      'tsconfig.json': TSCONFIG,
    };
    const frozen = make({
      ...files,
      'allow/multi.json': JSON.stringify({
        'src/a.ts': 2,
        'src/c.ts': {
          count: 2,
          reason: 'two constants of one contract, they are separated by a separate edit',
        },
      }),
    });
    expect(runGates(frozen, { BASELINE: 'allow/legacy.json' }).failed).toEqual([]);
    const added = make({ ...files, 'allow/multi.json': JSON.stringify({ 'src/a.ts': 2, 'src/c.ts': 2 }) });
    expect(runGates(added, { BASELINE: 'allow/legacy.json' }).failed).toEqual([
      'every allowance names a reason',
    ]);
    runGates(frozen, { BASELINE: 'allow/legacy.json', ARCH_UPDATE: '1' });
    expect(JSON.parse(readFileSync(join(frozen, 'allow/legacy.json'), 'utf8'))).toEqual({ 'src/a.ts': 2 });
  });

  /**
   * The factory of the destructive DDL gate (external audit 14.11.2026: previously
   * evaluateDestructiveMigrations did not have one). The fixture migrations: DROP COLUMN
   * requires a reason, CREATE TABLE does not.
   */
  const migrationFiles = (allowlist: unknown): Record<string, string> => ({
    'db/migrations/meta/_journal.json': JSON.stringify({
      version: '7',
      dialect: 'postgresql',
      entries: [{ idx: 0, version: '7', when: 1_700_000_000_000, tag: '0000_init', breakpoints: true }],
    }),
    'db/migrations/0000_init.sql':
      'CREATE TABLE "t" ("id" int);\n--> statement-breakpoint\nALTER TABLE "t" DROP COLUMN "legacy";\n',
    'allow/ddl.json': JSON.stringify(allowlist),
  });

  it('destructiveMigrations: an entry with a reason — all five checks are green', () => {
    const root = make(
      migrationFiles([
        {
          migration: '0000_init',
          operation: 'DROP COLUMN',
          objects: ['t.legacy'],
          reason:
            'The previous version does not read or write the column: checked against the code and the query logs.',
        },
      ]),
    );
    const outcome = runGates(root, {}, MIGRATIONS_SPEC);
    expect(outcome.failed).toEqual([]);
    expect(outcome.passed).toBe(5);
  });

  it('destructiveMigrations: without an entry "written in the allowlist" goes red, the rest is green', () => {
    const root = make(migrationFiles([]));
    const outcome = runGates(root, {}, MIGRATIONS_SPEC);
    expect(outcome.status).toBe(1);
    expect(outcome.failed).toEqual(['an operation that requires a reason is written in the allowlist']);
    expect(outcome.passed).toBe(4);
  });
});
