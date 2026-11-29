import { fixtureProject } from '../testing/fixture-project';
import { evaluateTestsRunInGroups } from './evaluate-tests-run-in-groups';

describe('evaluateTestsRunInGroups: tests only in groups', () => {
  const reason = 'coverage is not merged between groups, the run happens only in the CI runner';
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
      '# jest here in a comment does not count',
      // biome-ignore lint/suspicious/noTemplateCurlyInString: this is shell script text, not a JS template
      '"${BIN}/jest-groups" --out x.json -- "${BIN}/jest"',
      'node_modules/.bin/jest \\',
      '  --ci',
      'pnpm exec jest --runInBand src/b.spec.ts',
    ].join('\n'),
    'sub/package.json': JSON.stringify({ jest: { testEnvironment: 'node' }, scripts: { t: 'jest -i x' } }),
  });
  afterAll(() => project.cleanup());
  const config = { root: project.root };

  it('finds a full suite bypassing the runner, too many workers and a config without a ceiling', () => {
    const result = evaluateTestsRunInGroups(config, {
      hooks: ['check.sh', '.husky/pre-commit'],
      manifests: ['package.json', 'sub/package.json'],
      allowFullRun: { 'package.json › scripts.test:cov': reason },
    });
    expect(result.violations).toEqual([
      'package.json › scripts.test:all: a full jest suite bypassing jest-groups',
      'package.json › scripts.test:all: jest without --maxWorkers≤2',
      'package.json › scripts.test:wide: jest without --maxWorkers≤2',
      'jest.config.js: maxWorkers is not set to a number ≤2 (4)',
      'sub/package.json › jest: maxWorkers is not set to a number ≤2 (none)',
      'check.sh: a full jest suite bypassing jest-groups',
      'check.sh: jest without --maxWorkers≤2',
      '.husky/pre-commit: no file',
    ]);
    expect(result.sampleSize).toBe(10);
    expect(result.grouped).toBe(3);
    expect(result.stale).toEqual([]);
    expect(result.unexplained).toEqual([]);
  });

  it('without an allowance a direct test:cov is a violation; an allowance without a cause is stale, a short one is unexplained', () => {
    const strict = evaluateTestsRunInGroups(config, { hooks: [] });
    expect(strict.violations).toContain(
      'package.json › scripts.test:cov: a full jest suite bypassing jest-groups',
    );
    const loose = evaluateTestsRunInGroups(config, {
      hooks: [],
      allowFullRun: {
        'package.json › scripts.test:one': reason,
        'package.json › scripts.test:cov': 'needed',
      },
    });
    expect(loose.stale).toEqual(['package.json › scripts.test:one']);
    expect(loose.unexplained).toEqual(['package.json › scripts.test:cov']);
  });

  it('an allowance reason that is not a string is unexplained, not a TypeError', () => {
    const odd = evaluateTestsRunInGroups(config, {
      hooks: [],
      allowFullRun: { 'package.json › scripts.test:cov': 42 } as unknown as Record<string, string>,
    });
    expect(odd.unexplained).toEqual(['package.json › scripts.test:cov']);
  });

  /**
   * The worker ceiling from a JS config by AST: a comment with a number does not
   * count (the previous regular expression took the first text match — a false
   * green), an expression is "not set as a number", a single literal is a ceiling.
   */
  it.each([
    ['// was maxWorkers: 2\nmodule.exports = { maxWorkers: "100%" };\n', false],
    ['module.exports = { maxWorkers: Math.min(2, os.cpus().length) };\n', false],
    ['module.exports = { maxWorkers: 2 };\n', true],
  ])('jest.config.js %j — the ceiling counts: %s', (configText, capped) => {
    const project = fixtureProject({
      'package.json': JSON.stringify({ scripts: { test: 'jest-groups -- jest', one: 'jest src/a.spec.ts' } }),
      'jest.config.js': configText,
    });
    try {
      const result = evaluateTestsRunInGroups({ root: project.root }, { hooks: [] });
      expect(result.violations.some((line) => line.startsWith('jest.config.js: maxWorkers is not set'))).toBe(
        !capped,
      );
    } finally {
      project.cleanup();
    }
  });

  describe('the configuration limits the workers', () => {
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

    it('without a worker flag the configuration decides; a flag above the limit is always a violation', () => {
      const result = evaluateTestsRunInGroups(
        { root: capped.root },
        {
          hooks: ['check.sh'],
          allowFullRun: { 'package.json › scripts.test:watch': 'the watch mode runs the changed files' },
        },
      );
      expect(result.violations).toEqual(['package.json › scripts.test:wide: jest without --maxWorkers≤2']);
      expect(result.stale).toEqual([]);
    });
  });

  describe('flag values are not paths; --config is its own configuration', () => {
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

    it('the value of --testPathIgnorePatterns does not make a run targeted; --config is judged by the named file from the command directory', () => {
      const result = evaluateTestsRunInGroups(
        { root: flags.root },
        { hooks: [], manifests: ['package.json', 'sub/package.json'] },
      );
      expect(result.violations).toEqual([
        'package.json › scripts.ignored: a full jest suite bypassing jest-groups',
        'package.json › scripts.ignored-many: a full jest suite bypassing jest-groups',
        'package.json › scripts.db-wide: jest without --maxWorkers≤2',
        'package.json › scripts.db-none: no jest configuration test/none.json',
        'package.json › scripts.db-none: jest without --maxWorkers≤2',
        'sub/package.json › scripts.t: jest without --maxWorkers≤2',
      ]);
      expect(result.sampleSize).toBe(8);
    });
  });
});

/** External audit 14.11.2026: each fixture has both the allowed and the forbidden. */
describe('evaluateTestsRunInGroups: forms that used to be judged wrongly', () => {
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

  it('jest does not read the maxWorkers of a project: a root ceiling next to projects is a ceiling, one only in a project is not', () => {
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
      'package.json › scripts.one: jest without --maxWorkers≤2',
      'jest.config.js: maxWorkers is not set to a number ≤2 (none)',
    ]);
  });

  it('jest as an argument of printing or searching is not a run; command jest and npx jest are a run', () => {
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
      'package.json › scripts.run: a full jest suite bypassing jest-groups',
      'package.json › scripts.npx: a full jest suite bypassing jest-groups',
    ]);
    expect(result.sampleSize).toBe(2);
  });

  it('jest that does not run tests (--version, --listTests…) is not a run; a full run next to it is a violation', () => {
    const result = judge({
      'package.json': manifest({
        version: 'jest --version',
        list: 'jest --listTests',
        cache: 'jest --clearCache && jest --showConfig && jest -h',
        all: 'jest --ci',
      }),
      'jest.config.js': 'module.exports = { maxWorkers: 2 };\n',
    });
    expect(result.violations).toEqual([
      'package.json › scripts.all: a full jest suite bypassing jest-groups',
    ]);
    expect(result.sampleSize).toBe(1);
  });

  /**
   * External audit 14.11.2026: a redirection, the background and the "whole tree" pattern
   * made a full run "targeted"; `jest $F` is the form of the incident "an empty path
   * = the whole suite" (2889 tests in one process).
   */
  it('a redirection, the background, `.` and a substitution are a full suite; a path to a spec is targeted', () => {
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
      'package.json › scripts.tee: a full jest suite bypassing jest-groups',
      'package.json › scripts.file: a full jest suite bypassing jest-groups',
      'package.json › scripts.bg: a full jest suite bypassing jest-groups',
      'package.json › scripts.dot: a full jest suite bypassing jest-groups',
      'package.json › scripts.star: a full jest suite bypassing jest-groups',
      'package.json › scripts.variable: a full jest suite bypassing jest-groups',
      'package.json › scripts.quoted: a full jest suite bypassing jest-groups',
    ]);
  });

  it('--selectProjects selects a whole project — a full suite; a path next to it is targeted', () => {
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
      'package.json › scripts.all: a full jest suite bypassing jest-groups',
      'package.json › scripts.two: a full jest suite bypassing jest-groups',
    ]);
  });

  it('JSON that does not parse is a "not parsed" violation per file, not an exception', () => {
    expect(
      judge({ 'package.json': '{ scripts: }', 'check.sh': 'jest src/a.spec.ts --maxWorkers=2\n' }, [
        'check.sh',
      ]).violations,
    ).toEqual([expect.stringMatching(/^package\.json: JSON not parsed — /)]);
    expect(
      judge({
        'package.json': manifest({ one: 'jest src/a.spec.ts' }),
        'jest.config.json': '{"maxWorkers": 2,}',
      }).violations,
    ).toEqual([
      expect.stringMatching(/^jest\.config\.json: JSON not parsed — /),
      'package.json › scripts.one: jest without --maxWorkers≤2',
      'jest.config.json: maxWorkers is not set to a number ≤2 (none)',
    ]);
    expect(
      judge({
        'package.json': manifest({ one: 'jest src/a.spec.ts' }),
        'jest.config.json': '{"maxWorkers": 2}',
      }).violations,
    ).toEqual([]);
  });

  it('an inline --config that does not parse is a violation per place; a parseable one is a ceiling', () => {
    expect(
      judge({
        'package.json': manifest({
          bad: `jest --config '{maxWorkers:1}' src/a.spec.ts`,
          good: `jest --config '{"maxWorkers":1}' src/a.spec.ts`,
        }),
      }).violations,
    ).toEqual([
      expect.stringMatching(/^package\.json › scripts\.bad › --config: JSON not parsed — /),
      'package.json › scripts.bad: jest without --maxWorkers≤2',
    ]);
  });
});

/**
 * Gaps found by the mutations of the 15.11.2026 audit: the ceiling from `package.json › jest`, the
 * "not a run" branches, a missing manifest, a script that is not a string, an inline
 * configuration — each branch with an allowed and a forbidden case.
 */
describe('evaluateTestsRunInGroups: branches that used to be unchecked', () => {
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
    ['2 is a ceiling', 2, []],
    ['"2" as a string is a ceiling', '2', []],
    [
      '3 is above the limit',
      3,
      [
        'package.json › scripts.one: jest without --maxWorkers≤2',
        'package.json › jest: maxWorkers is not set to a number ≤2 (3)',
      ],
    ],
    [
      '"50%" is not a number',
      '50%',
      [
        'package.json › scripts.one: jest without --maxWorkers≤2',
        'package.json › jest: maxWorkers is not set to a number ≤2 (50%)',
      ],
    ],
    [
      'no field',
      undefined,
      [
        'package.json › scripts.one: jest without --maxWorkers≤2',
        'package.json › jest: maxWorkers is not set to a number ≤2 (none)',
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

  it('jest that is not an object means "no ceiling", not a TypeError', () => {
    expect(judge({ 'package.json': JSON.stringify({ scripts: one, jest: 5 }) }).violations).toEqual([
      'package.json › scripts.one: jest without --maxWorkers≤2',
      'package.json › jest: maxWorkers is not set to a number ≤2 (none)',
    ]);
  });

  it('a missing manifest is a violation; a script that is not a string is a violation per place', () => {
    expect(
      judge(
        { 'package.json': JSON.stringify({ scripts: { odd: 42, ok: 'tsc' } }) },
        { manifests: ['package.json', 'missing/package.json'] },
      ).violations,
    ).toEqual(['package.json › scripts.odd: not a string', 'missing/package.json: no file']);
  });

  it('a call that does not run tests does not count; one with an unparsed flag counts and is judged', () => {
    const result = judge({
      'package.json': JSON.stringify({
        scripts: { list: 'jest --listTests', odd: 'jest --listTests --frobnicate x' },
        jest: { maxWorkers: 2 },
      }),
    });
    expect(result.sampleSize).toBe(1);
    expect(result.violations).toEqual([
      'package.json › scripts.odd: jest flag --frobnicate is unknown, and the word after it (x) is its value or a path: not parsed',
      'package.json › scripts.odd: a full jest suite bypassing jest-groups',
    ]);
  });

  it('an inline --config: the ceiling is an integer not above the limit, with a space before the JSON too', () => {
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
      'package.json › scripts.wide: jest without --maxWorkers≤2',
      'package.json › scripts.none: jest without --maxWorkers≤2',
      'package.json › scripts.dynamic: --config is set by a substitution — the worker ceiling is not determined',
      'package.json › scripts.dynamic: jest without --maxWorkers≤2',
    ]);
  });
});
