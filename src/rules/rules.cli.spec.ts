import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { fixtureProject } from '../testing/fixture-project';

/**
 * Фабрики правил — тонкая обёртка над evaluate*: регистрируют describe/it в
 * спеке ПРОЕКТА. Проверяется собранный пакет (dist) настоящим jest на
 * проекте-фикстуре: так видно и что зелёное дерево проходит, и что каждое
 * нарушение действительно роняет проверку, и что ARCH_UPDATE=1 только понижает.
 */
const DIST_RULES = join(__dirname, '..', '..', 'dist', 'rules', 'rules.js');
const JEST = join(__dirname, '..', '..', 'node_modules', '.bin', 'jest');
if (!existsSync(DIST_RULES)) {
  throw new Error(`нет ${DIST_RULES}: сначала pnpm run build`);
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

/** Директива собрана из частей: иначе форматтер переписал бы её в исходнике спеки. */
const IGNORE = ['@ts', 'ignore'].join('-');
const TSCONFIG = JSON.stringify({ include: ['src'] });

interface Outcome {
  readonly status: number | null;
  readonly failed: string[];
  readonly passed: number;
}

/** Каталог библиотеки: её drizzle-orm (devDependency) — для фикстуры миграций. */
const LIBRARY_ROOT = join(__dirname, '..', '..');

/** Гейт разрушающего DDL: пути от корня, drizzle-orm — библиотеки (абсолютный путь). */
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
    throw new Error(`вложенный jest не записал отчёт (код ${result.status}): ${result.stderr.slice(-2000)}`);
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

describe('rules: обёртка jest на проекте-фикстуре', () => {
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

  it('чистое дерево — все проверки зелёные', () => {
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
    // 5 + 5 + 3 + 5 проверок (по одной — контроль правила) — выборка проверок не выродилась.
    expect(outcome.passed).toBe(18);
  });

  it('каждое нарушение роняет СВОЮ проверку', () => {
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
        'вне списка допущений нарушений нет',
        'список допущений не содержит устаревших записей',
        // Числовая запись без замороженной базы и пустая причина часов.
        'у каждого допущения названа причина',
        'у каждого допущения названа причина',
        'нет ни одного пустого каталога',
        'ни в одном проверяемом файле нет директив подавления ts-nocheck и ts-ignore',
      ].sort(),
    );
  });

  it('allowlist, которого нет, — отказ набора, а не пустой список', () => {
    // Всё прочее в фикстуре исправно: единственная причина отказа — нет файла.
    const root = make({
      'src/a.ts': 'export const a = 1;\n',
      'src/b.ts': 'export const b = 1;\n',
      'src/a.spec.ts': "it('a', () => expect(1).toBe(1));\n",
      'allow/clock.json': '{}',
      'tsconfig.json': TSCONFIG,
    });
    const outcome = runGates(root);
    expect(outcome.status).toBe(1);
    // Набор не собрался: тихий пустой список дал бы зелёные проверки.
    expect(outcome.passed).toBe(0);
  });

  it('выборка меньше порога — «не выродилась» краснеет, остальное зелёное', () => {
    const root = make({
      'src/a.ts': 'export const a = 1;\n',
      'src/a.spec.ts': "it('a', () => expect(1).toBe(1));\n",
      'allow/multi.json': '{}',
      'allow/clock.json': '{}',
      'tsconfig.json': TSCONFIG,
    });
    const outcome = runGates(root, { MIN_SAMPLE: '5' });
    expect(outcome.failed).toEqual(['выборка не выродилась']);
  });

  it('ARCH_UPDATE=1 только понижает: устаревшее уходит, нового нарушителя не вносит', () => {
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
   * Аудит 15.11.2026: числовая запись прежнего формата — только из
   * замороженной базы; новая (`src/c.ts`) — необъяснённая. ARCH_UPDATE=1
   * понижает и базу.
   */
  it('числовая запись — только из замороженной базы; ARCH_UPDATE=1 понижает и базу', () => {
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
        'src/c.ts': { count: 2, reason: 'две константы одного контракта, разносятся отдельной правкой' },
      }),
    });
    expect(runGates(frozen, { BASELINE: 'allow/legacy.json' }).failed).toEqual([]);
    const added = make({ ...files, 'allow/multi.json': JSON.stringify({ 'src/a.ts': 2, 'src/c.ts': 2 }) });
    expect(runGates(added, { BASELINE: 'allow/legacy.json' }).failed).toEqual([
      'у каждого допущения названа причина',
    ]);
    runGates(frozen, { BASELINE: 'allow/legacy.json', ARCH_UPDATE: '1' });
    expect(JSON.parse(readFileSync(join(frozen, 'allow/legacy.json'), 'utf8'))).toEqual({ 'src/a.ts': 2 });
  });

  /**
   * Фабрика гейта разрушающего DDL (внешний аудит 14.11.2026: прежде у
   * evaluateDestructiveMigrations её не было). Миграции фикстуры: DROP COLUMN
   * требует причины, CREATE TABLE — нет.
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

  it('destructiveMigrations: запись с причиной — все пять проверок зелёные', () => {
    const root = make(
      migrationFiles([
        {
          migration: '0000_init',
          operation: 'DROP COLUMN',
          objects: ['t.legacy'],
          reason: 'Прежняя версия колонку не читает и не пишет: проверено по коду и по логам запросов.',
        },
      ]),
    );
    const outcome = runGates(root, {}, MIGRATIONS_SPEC);
    expect(outcome.failed).toEqual([]);
    expect(outcome.passed).toBe(5);
  });

  it('destructiveMigrations: без записи краснеет «записана в allowlist», остальное зелёное', () => {
    const root = make(migrationFiles([]));
    const outcome = runGates(root, {}, MIGRATIONS_SPEC);
    expect(outcome.status).toBe(1);
    expect(outcome.failed).toEqual(['операция, требующая причины, записана в allowlist']);
    expect(outcome.passed).toBe(4);
  });
});
