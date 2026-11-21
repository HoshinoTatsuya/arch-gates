import { createRequire } from 'node:module';
import { join } from 'node:path';

import { evaluateDestructiveMigrations } from '../migrations/evaluate-destructive-migrations';
import { evaluateAlertRules } from '../rules/evaluate-alert-rules';
import { evaluateHandBuiltErrors } from '../rules/evaluate-hand-built-errors';
import { evaluateTestsRunInGroups } from '../rules/evaluate-tests-run-in-groups';
import { evaluateTypeCheckSuppressions } from '../rules/evaluate-type-check-suppressions';
import { fixtureProject } from '../testing/fixture-project';
import { compareAllowlist } from './compare-allowlist';
import { LEGACY_REASON } from './normalize-allowlist';

const { load } = createRequire(__filename)('js-yaml') as { load: (text: string) => unknown };

/**
 * Находка на настоящем коде: одна причина-заглушка длиннее 30 знаков стояла
 * у 120 записей allowlist в 10 пакетах, и порог длины её принимал. Порог
 * отличает «надо» от фразы, но не фразу-заглушку от объяснения. Поэтому:
 *  - одинаковая (после нормализации регистра, пробелов и имени самой записи)
 *    причина у нескольких записей — необъяснённая у КАЖДОЙ, с перечнем;
 *  - честная общая причина — только явной группой `[группа имя] …`;
 *  - причина, в которой без слов из закрытого набора заглушек (TODO,
 *    «временно», «потом поделим», legacy, «при следующей правке») не остаётся
 *    порога, — необъяснённая.
 */
const PLACEHOLDER = 'Объявления этого файла делятся при следующей правке файла';
const allowlistOf = (reasons: Readonly<Record<string, string>>) =>
  Object.fromEntries(Object.entries(reasons).map(([file, reason]) => [file, { count: 1, reason }]));
const unexplainedOf = (reasons: Readonly<Record<string, string>>): string[] =>
  compareAllowlist(new Map(), allowlistOf(reasons), (file) => [file]).unexplained;

describe('причина допущения: одна фраза на много записей — не причина', () => {
  it('три записи с одинаковой причиной длиннее порога — необъяснённая каждая, с перечнем записей', () => {
    expect(
      unexplainedOf({
        'src/a.ts': 'тип выведен из словаря значений и без него не существует',
        'src/b.ts': 'тип выведен из словаря значений и без него не существует',
        'src/c.ts': 'тип выведен из словаря значений и без него не существует',
        'src/d.ts': 'фабрика и её результат: тип выведен из ReturnType фабрики',
      }),
    ).toEqual(
      ['src/a.ts', 'src/b.ts', 'src/c.ts'].map(
        (file) =>
          `${file}: та же причина у 3 записей (src/a.ts, src/b.ts, src/c.ts) — общая фраза не объясняет ни одну; общую причину назовите группой «[группа <имя>] …»`,
      ),
    );
  });

  it('совпадение после нормализации: регистр, пробелы, ё, точка в конце и имя самой записи', () => {
    const result = unexplainedOf({
      'src/a.ts': 'a.ts — тип  выведен из словаря значений, отдельно не нужен.',
      'src/b.ts': 'B.ts — Тип выведен из словаря значений, отдельно не нужён',
    });
    expect(result.map((line) => line.split(':')[0])).toEqual(['src/a.ts', 'src/b.ts']);
  });

  it('разные причины и две записи явной группы — объяснены; группа не прячет заглушку', () => {
    expect(
      unexplainedOf({
        'src/a.ts': '[группа вывод-типа] тип выведен из словаря значений и без него не существует',
        'src/b.ts': '[группа вывод-типа] тип выведен из словаря значений и без него не существует',
        'src/c.ts': 'кэш программ на процесс и его потолок — внутреннее состояние одной функции',
      }),
    ).toEqual([]);
    const placeholderGroup = unexplainedOf({
      'src/a.ts': `[группа потом] ${PLACEHOLDER}`,
      'src/b.ts': `[группа потом] ${PLACEHOLDER}`,
    });
    expect(placeholderGroup.map((line) => line.split(':')[0])).toEqual(['src/a.ts', 'src/b.ts']);
    expect(placeholderGroup[0]).toMatch(/заглушка/);
  });

  it('заглушка из закрытого набора у ОДНОЙ записи — необъяснённая; слово внутри объяснения — нет', () => {
    const result = unexplainedOf({
      'src/a.ts': PLACEHOLDER,
      'src/b.ts': 'TODO: потом поделим, пока так, временно',
      'src/c.ts': 'legacy, разделим в следующей итерации, временное решение',
      // Слово из набора внутри настоящего объяснения и в составе идентификатора — не заглушка.
      'src/d.ts': 'LEGACY_REASON и legacyBaseline — значение формата нормализации, читается сверкой',
      'src/e.ts': 'временно: драйвер до версии 9 не отдаёт тип ответа, обёртка уходит вместе с ним',
    });
    expect(result.map((line) => line.split(':')[0])).toEqual(['src/a.ts', 'src/b.ts', 'src/c.ts']);
    for (const line of result) {
      expect(line).toMatch(/заглушка/);
    }
  });

  it('слово из набора внутри другого слова не вычитается: порог на грани держит честную причину', () => {
    // todo, wip, xxx, потом — только части слов; без границ слова остаток стал бы короче порога.
    const reason = 'todolist, wipeout, xxxl и потомки одного типа';
    const allowlist = { 'src/a.ts': { count: 1, reason } };
    expect(compareAllowlist(new Map(), allowlist, (file) => [file], reason.length - 1).unexplained).toEqual(
      [],
    );
    // Контроль: то же на словах целиком — заглушка.
    const words = { 'src/a.ts': { count: 1, reason: 'todo, wip, xxx, потом, legacy, временно' } };
    expect(compareAllowlist(new Map(), words, (file) => [file], 30).unexplained[0]).toMatch(/заглушка/);
  });

  it('заглушка прежнего формата из замороженной базы — не «одинаковая причина»', () => {
    expect(
      compareAllowlist(
        new Map(),
        {
          'src/a.ts': { count: 1, reason: LEGACY_REASON },
          'src/b.ts': { count: 2, reason: LEGACY_REASON },
        },
        (file) => [file],
      ).unexplained,
    ).toEqual([]);
  });
});

/**
 * «Применено везде» — перечнем: каждое место, где гейт судит причину, на
 * одинаковой причине у двух записей отвечает «необъяснённая».
 */
describe('одинаковая причина — необъяснённая в каждом гейте с причинами', () => {
  const SHARED = 'этот путь вне сборки до удаления, код нигде не исполняется';
  const LONG_SHARED = 'Прежняя версия приложения объект не читает и не пишет: замер прода и ревью схемы.';

  it('typeCheckNotSuppressed: allowUnchecked', () => {
    const project = fixtureProject({
      'tsconfig.json': JSON.stringify({ include: ['src/main'] }),
      'src/main/a.ts': 'export const a = 1;\n',
      'src/old/b.ts': 'export const b = 1;\n',
      'src/gone/c.ts': 'export const c = 1;\n',
    });
    try {
      const result = evaluateTypeCheckSuppressions({ root: project.root }, ['tsconfig.json'], undefined, {
        allowUnchecked: { 'src/old': SHARED, 'src/gone': SHARED },
      });
      expect(result.uncovered).toEqual([]);
      expect(result.unexplained.map((line) => line.split(':')[0])).toEqual(['src/old', 'src/gone']);
    } finally {
      project.cleanup();
    }
  });

  it('testsRunInGroups: allowFullRun', () => {
    const project = fixtureProject({
      'package.json': JSON.stringify({
        scripts: { 'test:a': 'jest --coverage', 'test:b': 'jest --ci' },
        jest: { maxWorkers: 2 },
      }),
    });
    try {
      const result = evaluateTestsRunInGroups(
        { root: project.root },
        {
          hooks: [],
          allowFullRun: { 'package.json › scripts.test:a': SHARED, 'package.json › scripts.test:b': SHARED },
        },
      );
      expect(result.unexplained.map((line) => line.split(': ')[0])).toEqual([
        'package.json › scripts.test:a',
        'package.json › scripts.test:b',
      ]);
    } finally {
      project.cleanup();
    }
  });

  it('alertRules: observeOnly', () => {
    const project = fixtureProject({
      'src/metrics.ts': [
        "export const a = new Counter({ name: 'a_total', help: 'x' });",
        "export const b = new Counter({ name: 'b_total', help: 'x' });",
        'declare const Counter: new (options: { name: string; help: string }) => unknown;',
      ].join('\n'),
      'rules.yml': 'groups: []\n',
      'ok.cjs': "console.log('SUCCESS');\n",
    });
    try {
      const result = evaluateAlertRules(
        { root: project.root },
        {
          rulesFiles: ['rules.yml'],
          loadYaml: load,
          promtool: [process.execPath, 'ok.cjs'],
          observeOnly: { a_total: SHARED, b_total: SHARED },
        },
      );
      expect(result.uncovered).toEqual([]);
      expect(result.unexplained.map((line) => line.split(':')[0])).toEqual(['a_total', 'b_total']);
    } finally {
      project.cleanup();
    }
  });

  it('handBuiltErrors: allowlist', () => {
    const project = fixtureProject({
      'tsconfig.json': JSON.stringify({
        compilerOptions: { strict: true, target: 'es2022', module: 'commonjs', lib: ['es2022'] },
        include: ['src'],
      }),
      'tsconfig.build.json': JSON.stringify({ extends: './tsconfig.json' }),
      'src/a.ts': "export const a = (): never => { throw new Error('a'); };\n",
      'src/b.ts': "export const b = (): never => { throw new Error('b'); };\n",
    });
    try {
      const result = evaluateHandBuiltErrors({ root: project.root }, {
        'src/a.ts': { reason: SHARED, sites: { a: 1 } },
        'src/b.ts': { reason: SHARED, sites: { b: 1 } },
      } as unknown as Parameters<typeof evaluateHandBuiltErrors>[1]);
      expect(result.unexplained.map((line) => line.split(':')[0])).toEqual(['src/a.ts', 'src/b.ts']);
    } finally {
      project.cleanup();
    }
  });

  it('destructiveMigrations: записи разных миграций с одной причиной', () => {
    const project = fixtureProject({
      'migrations/meta/_journal.json': JSON.stringify({
        version: '7',
        dialect: 'postgresql',
        entries: ['0000_a', '0001_b'].map((tag, idx) => ({
          idx,
          version: '7',
          when: 1_700_000_000_000 + idx,
          tag,
          breakpoints: true,
        })),
      }),
      'migrations/0000_a.sql': 'DROP TABLE "x";',
      'migrations/0001_b.sql': 'DROP TABLE "y";',
    });
    try {
      const report = evaluateDestructiveMigrations({
        migrationsFolder: join(project.root, 'migrations'),
        allowlist: [
          { migration: '0000_a', operation: 'DROP TABLE', objects: ['x'], reason: LONG_SHARED },
          { migration: '0001_b', operation: 'DROP TABLE', objects: ['y'], reason: LONG_SHARED },
        ],
        drizzleFrom: join(__dirname, '..', '..'),
      });
      expect(report.missing).toEqual([]);
      expect(report.invalid.map((line) => line.split(':')[0])).toEqual(['#0', '#1']);
    } finally {
      project.cleanup();
    }
  });
});
