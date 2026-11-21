import { fixtureProject } from '../testing/fixture-project';
import { evaluateTestsRunInGroups } from './evaluate-tests-run-in-groups';

describe('evaluateTestsRunInGroups: тесты только группами', () => {
  const reason = 'покрытие между группами не сливается, прогон только в CI-раннере';
  const project = fixtureProject({
    'package.json': JSON.stringify({
      scripts: {
        test: 'jest-groups --out node_modules/.cache/report.json -- jest',
        'test:arch': 'jest-groups -- jest --testPathPatterns src/architecture',
        'test:one': 'jest src/a.spec.ts --maxWorkers=2',
        'test:all': 'jest',
        'test:wide': 'jest src/a.spec.ts --maxWorkers=50%',
        'test:cov': 'jest --coverage --maxWorkers 2',
        build: 'tsc -p tsconfig.build.json',
      },
    }),
    'jest.config.js': 'module.exports = { maxWorkers: 4 };\n',
    'check.sh': [
      '#!/usr/bin/env bash',
      '# jest здесь в комментарии не считается',
      // biome-ignore lint/suspicious/noTemplateCurlyInString: это текст скрипта оболочки, а не шаблон JS
      '"${BIN}/jest-groups" --out x.json -- "${BIN}/jest"',
      'node_modules/.bin/jest \\',
      '  --ci',
      'pnpm exec jest --runInBand src/b.spec.ts',
    ].join('\n'),
    'sub/package.json': JSON.stringify({ jest: { testEnvironment: 'node' }, scripts: { t: 'jest -i x' } }),
  });
  afterAll(() => project.cleanup());
  const config = { root: project.root };

  it('находит полный набор мимо раннера, превышение воркеров и конфиг без потолка', () => {
    const result = evaluateTestsRunInGroups(config, {
      hooks: ['check.sh', '.husky/pre-commit'],
      manifests: ['package.json', 'sub/package.json'],
      allowFullRun: { 'package.json › scripts.test:cov': reason },
    });
    expect(result.violations).toEqual([
      'package.json › scripts.test:all: полный набор jest мимо jest-groups',
      'package.json › scripts.test:all: jest без --maxWorkers≤2',
      'package.json › scripts.test:wide: jest без --maxWorkers≤2',
      'jest.config.js: maxWorkers не задан числом ≤2 (4)',
      'sub/package.json › jest: maxWorkers не задан числом ≤2 (нет)',
      'check.sh: полный набор jest мимо jest-groups',
      'check.sh: jest без --maxWorkers≤2',
      '.husky/pre-commit: файла нет',
    ]);
    expect(result.sampleSize).toBe(10);
    expect(result.grouped).toBe(3);
    expect(result.stale).toEqual([]);
    expect(result.unexplained).toEqual([]);
  });

  it('без допущения прямой test:cov — нарушение; допущение без повода — устаревшее, короткое — необъяснённое', () => {
    const strict = evaluateTestsRunInGroups(config, { hooks: [] });
    expect(strict.violations).toContain(
      'package.json › scripts.test:cov: полный набор jest мимо jest-groups',
    );
    const loose = evaluateTestsRunInGroups(config, {
      hooks: [],
      allowFullRun: { 'package.json › scripts.test:one': reason, 'package.json › scripts.test:cov': 'надо' },
    });
    expect(loose.stale).toEqual(['package.json › scripts.test:one']);
    expect(loose.unexplained).toEqual(['package.json › scripts.test:cov']);
  });

  it('причина допущения не строкой — необъяснённая, а не TypeError', () => {
    const odd = evaluateTestsRunInGroups(config, {
      hooks: [],
      allowFullRun: { 'package.json › scripts.test:cov': 42 } as unknown as Record<string, string>,
    });
    expect(odd.unexplained).toEqual(['package.json › scripts.test:cov']);
  });

  /**
   * Потолок воркеров из JS-конфига — по AST: комментарий с числом не
   * засчитывается (прежняя регулярка брала первое совпадение текста — ложно-
   * зелёный), выражение — «не задан числом», единственный литерал — потолок.
   */
  it.each([
    ['// было maxWorkers: 2\nmodule.exports = { maxWorkers: "100%" };\n', false],
    ['module.exports = { maxWorkers: Math.min(2, os.cpus().length) };\n', false],
    ['module.exports = { maxWorkers: 2 };\n', true],
  ])('jest.config.js %j — потолок засчитан: %s', (configText, capped) => {
    const project = fixtureProject({
      'package.json': JSON.stringify({ scripts: { test: 'jest-groups -- jest', one: 'jest src/a.spec.ts' } }),
      'jest.config.js': configText,
    });
    try {
      const result = evaluateTestsRunInGroups({ root: project.root }, { hooks: [] });
      expect(result.violations.some((line) => line.startsWith('jest.config.js: maxWorkers не задан'))).toBe(
        !capped,
      );
    } finally {
      project.cleanup();
    }
  });

  describe('конфигурация ограничивает воркеров', () => {
    const capped = fixtureProject({
      'package.json': JSON.stringify({
        scripts: {
          test: 'jest-groups -- jest',
          'test:watch': 'jest --watch',
          'test:one': 'jest src/a.spec.ts',
          'test:wide': 'jest src/a.spec.ts --maxWorkers=8',
        },
      }),
      'jest.config.js': 'module.exports = { maxWorkers: 2 };\n',
      'check.sh': 'node_modules/.bin/jest src/b.spec.ts\n',
    });
    afterAll(() => capped.cleanup());

    it('без флага воркеров берёт конфигурация; флаг выше предела — нарушение всегда', () => {
      const result = evaluateTestsRunInGroups(
        { root: capped.root },
        {
          hooks: ['check.sh'],
          allowFullRun: { 'package.json › scripts.test:watch': 'режим наблюдения гоняет изменённые файлы' },
        },
      );
      expect(result.violations).toEqual(['package.json › scripts.test:wide: jest без --maxWorkers≤2']);
      expect(result.stale).toEqual([]);
    });
  });

  describe('значения флагов — не пути; --config — своя конфигурация', () => {
    const flags = fixtureProject({
      'package.json': JSON.stringify({
        scripts: {
          ignored: 'jest --testPathIgnorePatterns /node_modules/',
          'ignored-many': 'jest --testPathIgnorePatterns a b --ci',
          rooted: 'jest --roots src lib --maxWorkers=2 src/a.spec.ts',
          'db-wide': 'jest --config test/jest-db-wide.json src/x.db-spec.ts',
          'db-ok': 'jest --config=test/jest-db.json src/x.db-spec.ts',
          'db-none': 'jest -c test/none.json src/x.db-spec.ts',
          inline: `jest --config '{"maxWorkers":1}' src/a.spec.ts`,
        },
      }),
      'jest.config.js': 'module.exports = { maxWorkers: 2 };\n',
      'test/jest-db-wide.json': JSON.stringify({ maxWorkers: 4 }),
      'test/jest-db.json': JSON.stringify({ maxWorkers: 1 }),
      'sub/package.json': JSON.stringify({ scripts: { t: 'jest --config jest.sub.json x.spec.ts' } }),
      'sub/jest.config.js': 'module.exports = { maxWorkers: 1 };\n',
      'sub/jest.sub.json': JSON.stringify({ testEnvironment: 'node' }),
    });
    afterAll(() => flags.cleanup());

    it('значение --testPathIgnorePatterns не делает прогон точечным; --config судится по названному файлу от каталога команды', () => {
      const result = evaluateTestsRunInGroups(
        { root: flags.root },
        { hooks: [], manifests: ['package.json', 'sub/package.json'] },
      );
      expect(result.violations).toEqual([
        'package.json › scripts.ignored: полный набор jest мимо jest-groups',
        'package.json › scripts.ignored-many: полный набор jest мимо jest-groups',
        'package.json › scripts.db-wide: jest без --maxWorkers≤2',
        'package.json › scripts.db-none: конфигурации jest test/none.json нет',
        'package.json › scripts.db-none: jest без --maxWorkers≤2',
        'sub/package.json › scripts.t: jest без --maxWorkers≤2',
      ]);
      expect(result.sampleSize).toBe(8);
    });
  });
});

/** Внешний аудит 14.11.2026: каждая фикстура — и разрешённое, и запрещённое. */
describe('evaluateTestsRunInGroups: формы, которые прежде судились неверно', () => {
  const projects: Array<{ cleanup(): void }> = [];
  afterAll(() => {
    for (const project of projects) {
      project.cleanup();
    }
  });
  const judge = (files: Record<string, string>, hooks: readonly string[] = []) => {
    const project = fixtureProject(files);
    projects.push(project);
    return evaluateTestsRunInGroups({ root: project.root }, { hooks });
  };
  const manifest = (scripts: Record<string, string>): string => JSON.stringify({ scripts });

  it('maxWorkers проекта jest не читает: корневой потолок рядом с проектами — потолок, только в проекте — нет', () => {
    expect(
      judge({
        'package.json': manifest({ one: 'jest src/a.spec.ts' }),
        'jest.config.js':
          'module.exports = { maxWorkers: 2, projects: [{ maxWorkers: 2 }, { maxWorkers: 4 }] };\n',
      }).violations,
    ).toEqual([]);
    expect(
      judge({
        'package.json': manifest({ one: 'jest src/a.spec.ts' }),
        'jest.config.js': 'module.exports = { projects: [{ maxWorkers: 2 }] };\n',
      }).violations,
    ).toEqual([
      'package.json › scripts.one: jest без --maxWorkers≤2',
      'jest.config.js: maxWorkers не задан числом ≤2 (нет)',
    ]);
  });

  it('jest аргументом печати или поиска — не запуск; command jest и npx jest — запуск', () => {
    const result = judge({
      'package.json': manifest({
        say: 'echo jest && printf jest',
        find: 'which jest && type jest && command -v jest',
        run: 'command jest',
        npx: 'CI=1 npx jest',
      }),
      'jest.config.js': 'module.exports = { maxWorkers: 2 };\n',
    });
    expect(result.violations).toEqual([
      'package.json › scripts.run: полный набор jest мимо jest-groups',
      'package.json › scripts.npx: полный набор jest мимо jest-groups',
    ]);
    expect(result.sampleSize).toBe(2);
  });

  it('jest, не запускающий тесты (--version, --listTests…), — не прогон; рядом полный прогон — нарушение', () => {
    const result = judge({
      'package.json': manifest({
        version: 'jest --version',
        list: 'jest --listTests',
        cache: 'jest --clearCache && jest --showConfig && jest -h',
        all: 'jest --ci',
      }),
      'jest.config.js': 'module.exports = { maxWorkers: 2 };\n',
    });
    expect(result.violations).toEqual(['package.json › scripts.all: полный набор jest мимо jest-groups']);
    expect(result.sampleSize).toBe(1);
  });

  /**
   * Внешний аудит 14.11.2026: перенаправление, фон и шаблон «всё дерево»
   * делали полный прогон «точечным»; `jest $F` — форма инцидента «пустой путь
   * = весь набор» (2889 тестов одним процессом).
   */
  it('перенаправление, фон, `.` и подстановка — полный набор; путь к спеке — точечный', () => {
    expect(
      judge({
        'package.json': manifest({
          tee: 'jest --ci --maxWorkers=2 2>&1 | tee log',
          file: 'jest --maxWorkers=2 > out.txt',
          bg: 'jest --maxWorkers=2 &',
          dot: 'jest --maxWorkers=2 .',
          star: 'jest --maxWorkers=2 "*"',
          variable: 'jest --maxWorkers=2 $F',
          quoted: 'jest --maxWorkers=2 "$@"',
          one: 'jest --maxWorkers=2 src/a.spec.ts 2>&1 | tee log',
        }),
        'jest.config.js': 'module.exports = { maxWorkers: 2 };\n',
      }).violations,
    ).toEqual([
      'package.json › scripts.tee: полный набор jest мимо jest-groups',
      'package.json › scripts.file: полный набор jest мимо jest-groups',
      'package.json › scripts.bg: полный набор jest мимо jest-groups',
      'package.json › scripts.dot: полный набор jest мимо jest-groups',
      'package.json › scripts.star: полный набор jest мимо jest-groups',
      'package.json › scripts.variable: полный набор jest мимо jest-groups',
      'package.json › scripts.quoted: полный набор jest мимо jest-groups',
    ]);
  });

  it('--selectProjects выбирает целый проект — полный набор; путь рядом — точечный', () => {
    expect(
      judge({
        'package.json': manifest({
          all: 'jest --selectProjects all --maxWorkers=2',
          two: 'jest --selectProjects unit db --maxWorkers=2',
          one: 'jest --selectProjects unit --maxWorkers=2 src/a.spec.ts',
        }),
        'jest.config.js': 'module.exports = { maxWorkers: 2 };\n',
      }).violations,
    ).toEqual([
      'package.json › scripts.all: полный набор jest мимо jest-groups',
      'package.json › scripts.two: полный набор jest мимо jest-groups',
    ]);
  });

  it('JSON, который не разбирается, — нарушение «не разобран» по файлу, а не исключение', () => {
    expect(
      judge({ 'package.json': '{ scripts: }', 'check.sh': 'jest src/a.spec.ts --maxWorkers=2\n' }, [
        'check.sh',
      ]).violations,
    ).toEqual([expect.stringMatching(/^package\.json: JSON не разобран — /)]);
    expect(
      judge({
        'package.json': manifest({ one: 'jest src/a.spec.ts' }),
        'jest.config.json': '{"maxWorkers": 2,}',
      }).violations,
    ).toEqual([
      expect.stringMatching(/^jest\.config\.json: JSON не разобран — /),
      'package.json › scripts.one: jest без --maxWorkers≤2',
      'jest.config.json: maxWorkers не задан числом ≤2 (нет)',
    ]);
    expect(
      judge({
        'package.json': manifest({ one: 'jest src/a.spec.ts' }),
        'jest.config.json': '{"maxWorkers": 2}',
      }).violations,
    ).toEqual([]);
  });

  it('встроенная --config, которая не разбирается, — нарушение по месту; разбираемая — потолок', () => {
    expect(
      judge({
        'package.json': manifest({
          bad: `jest --config '{maxWorkers:1}' src/a.spec.ts`,
          good: `jest --config '{"maxWorkers":1}' src/a.spec.ts`,
        }),
      }).violations,
    ).toEqual([
      expect.stringMatching(/^package\.json › scripts\.bad › --config: JSON не разобран — /),
      'package.json › scripts.bad: jest без --maxWorkers≤2',
    ]);
  });
});

/**
 * Пробелы мутаций аудита 15.11.2026: потолок из `package.json › jest`, ветки
 * «не прогон», отсутствующий манифест, скрипт не строкой, встроенная
 * конфигурация — каждая ветка с разрешённым и запрещённым случаем.
 */
describe('evaluateTestsRunInGroups: ветки, которые прежде не проверялись', () => {
  const projects: Array<{ cleanup(): void }> = [];
  afterAll(() => {
    for (const project of projects) {
      project.cleanup();
    }
  });
  const judge = (files: Record<string, string>, options: { manifests?: readonly string[] } = {}) => {
    const project = fixtureProject(files);
    projects.push(project);
    return evaluateTestsRunInGroups({ root: project.root }, { hooks: [], ...options });
  };
  const one = { one: 'jest src/a.spec.ts' };

  it.each<[string, unknown, readonly string[]]>([
    ['2 — потолок', 2, []],
    ['"2" строкой — потолок', '2', []],
    [
      '3 — выше предела',
      3,
      [
        'package.json › scripts.one: jest без --maxWorkers≤2',
        'package.json › jest: maxWorkers не задан числом ≤2 (3)',
      ],
    ],
    [
      '"50%" — не число',
      '50%',
      [
        'package.json › scripts.one: jest без --maxWorkers≤2',
        'package.json › jest: maxWorkers не задан числом ≤2 (50%)',
      ],
    ],
    [
      'нет поля',
      undefined,
      [
        'package.json › scripts.one: jest без --maxWorkers≤2',
        'package.json › jest: maxWorkers не задан числом ≤2 (нет)',
      ],
    ],
  ])('package.json › jest.maxWorkers %s', (_name, maxWorkers, violations) => {
    expect(
      judge({
        'package.json': JSON.stringify({
          scripts: one,
          jest: maxWorkers === undefined ? {} : { maxWorkers },
        }),
      }).violations,
    ).toEqual(violations);
  });

  it('jest не объектом — «потолка нет», а не TypeError', () => {
    expect(judge({ 'package.json': JSON.stringify({ scripts: one, jest: 5 }) }).violations).toEqual([
      'package.json › scripts.one: jest без --maxWorkers≤2',
      'package.json › jest: maxWorkers не задан числом ≤2 (нет)',
    ]);
  });

  it('манифеста нет — нарушение; скрипт не строкой — нарушение по месту', () => {
    expect(
      judge(
        { 'package.json': JSON.stringify({ scripts: { odd: 42, ok: 'tsc' } }) },
        { manifests: ['package.json', 'missing/package.json'] },
      ).violations,
    ).toEqual(['package.json › scripts.odd: не строка', 'missing/package.json: файла нет']);
  });

  it('вызов, не запускающий тесты, не считается; с неразобранным ключом — считается и судится', () => {
    const result = judge({
      'package.json': JSON.stringify({
        scripts: { list: 'jest --listTests', odd: 'jest --listTests --frobnicate x' },
        jest: { maxWorkers: 2 },
      }),
    });
    expect(result.sampleSize).toBe(1);
    expect(result.violations).toEqual([
      'package.json › scripts.odd: ключ jest --frobnicate неизвестен, а слово за ним (x) — его значение или путь: не разобрано',
      'package.json › scripts.odd: полный набор jest мимо jest-groups',
    ]);
  });

  it('встроенная --config: потолок — целое число не выше предела, с пробелом перед JSON тоже', () => {
    expect(
      judge({
        'package.json': JSON.stringify({
          scripts: {
            spaced: `jest --config ' {"maxWorkers":1}' src/a.spec.ts`,
            wide: `jest --config '{"maxWorkers":3}' src/a.spec.ts`,
            none: `jest --config '{"testEnvironment":"node"}' src/a.spec.ts`,
            dynamic: 'jest --config "$CFG" src/a.spec.ts',
            dotted: 'jest --config ./test/db.json src/a.spec.ts',
          },
        }),
        'test/db.json': JSON.stringify({ maxWorkers: 1 }),
      }).violations,
    ).toEqual([
      'package.json › scripts.wide: jest без --maxWorkers≤2',
      'package.json › scripts.none: jest без --maxWorkers≤2',
      'package.json › scripts.dynamic: --config задан подстановкой — потолок воркеров не определён',
      'package.json › scripts.dynamic: jest без --maxWorkers≤2',
    ]);
  });
});
