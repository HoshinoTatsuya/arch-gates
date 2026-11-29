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
 * A finding on real code: one placeholder reason longer than 30 characters stood
 * on 120 allowlist entries in 10 packages, and the length threshold accepted it. The threshold
 * tells "needed" from a phrase, but not a placeholder phrase from an explanation. Hence:
 *  - an identical (after normalizing case, spaces and the entry's own name)
 *    reason on several entries is unexplained on EACH one, with a list;
 *  - an honest shared reason only as an explicit group `[group name] …`;
 *  - a reason in which, without the words from the closed set of placeholders (TODO,
 *    "temporary", "will split later", legacy, "on the next edit"), less than the
 *    threshold remains is unexplained.
 */
const PLACEHOLDER = 'Declarations of this file will be split on the next edit of the file';
const allowlistOf = (reasons: Readonly<Record<string, string>>) =>
  Object.fromEntries(Object.entries(reasons).map(([file, reason]) => [file, { count: 1, reason }]));
const unexplainedOf = (reasons: Readonly<Record<string, string>>): string[] =>
  compareAllowlist(new Map(), allowlistOf(reasons), (file) => [file]).unexplained;

describe('allowance reason: one phrase for many entries is not a reason', () => {
  it('three entries with the same reason longer than the threshold — each one unexplained, with the list of entries', () => {
    expect(
      unexplainedOf({
        'src/a.ts': 'the type is derived from the value dictionary and does not exist without it',
        'src/b.ts': 'the type is derived from the value dictionary and does not exist without it',
        'src/c.ts': 'the type is derived from the value dictionary and does not exist without it',
        'src/d.ts': 'a factory and its result: the type is derived from the ReturnType of the factory',
      }),
    ).toEqual(
      ['src/a.ts', 'src/b.ts', 'src/c.ts'].map(
        (file) =>
          `${file}: the same reason on 3 entries (src/a.ts, src/b.ts, src/c.ts) — a shared phrase explains none of them; name a shared reason with a group "[group <name>] …"`,
      ),
    );
  });

  it('a match after normalization: case, spaces, Cyrillic io, a final dot and the own name of the entry', () => {
    const result = unexplainedOf({
      // Cyrillic small ie (U+0435) in the first reason, Cyrillic small io (U+0451) in the second: one letter for the judge.
      'src/a.ts': 'a.ts — the type  is derived from the value dictionary, not needed separately: \u0435.',
      'src/b.ts': 'B.ts — The type is derived from the value dictionary, not needed separately: \u0451',
    });
    expect(result.map((line) => line.split(':')[0])).toEqual(['src/a.ts', 'src/b.ts']);
  });

  it('different reasons and two entries of an explicit group are explained; a group does not hide a placeholder', () => {
    expect(
      unexplainedOf({
        'src/a.ts':
          '[group type-derivation] the type is derived from the value dictionary and does not exist without it',
        'src/b.ts':
          '[group type-derivation] the type is derived from the value dictionary and does not exist without it',
        'src/c.ts': 'a program cache per process and its ceiling are internal state of one function',
      }),
    ).toEqual([]);
    const placeholderGroup = unexplainedOf({
      'src/a.ts': `[group later] ${PLACEHOLDER}`,
      'src/b.ts': `[group later] ${PLACEHOLDER}`,
    });
    expect(placeholderGroup.map((line) => line.split(':')[0])).toEqual(['src/a.ts', 'src/b.ts']);
    expect(placeholderGroup[0]).toMatch(/placeholder/);
  });

  it('a placeholder from the closed set on ONE entry is unexplained; a word inside an explanation is not', () => {
    const result = unexplainedOf({
      'src/a.ts': PLACEHOLDER,
      'src/b.ts': 'TODO: will split later, for now, temporarily',
      'src/c.ts': 'legacy, will split in the next iteration, a temporary solution',
      // A word from the set inside a real explanation and as part of an identifier is not a placeholder.
      'src/d.ts':
        'LEGACY_REASON and legacyBaseline are a value of the normalization format, read by the comparison',
      'src/e.ts':
        'temporarily: the driver before version 9 does not return the response type, the wrapper goes away with it',
    });
    expect(result.map((line) => line.split(':')[0])).toEqual(['src/a.ts', 'src/b.ts', 'src/c.ts']);
    for (const line of result) {
      expect(line).toMatch(/placeholder/);
    }
  });

  it('a word from the set inside another word is not subtracted: a threshold on the edge holds an honest reason', () => {
    // todo, wip, xxx, later are only parts of words; without word boundaries the remainder would be shorter than the threshold.
    const reason = 'todolist, wipeout, xxxl and laterals of one type';
    const allowlist = { 'src/a.ts': { count: 1, reason } };
    expect(compareAllowlist(new Map(), allowlist, (file) => [file], reason.length - 1).unexplained).toEqual(
      [],
    );
    // Control: the same with whole words is a placeholder.
    const words = { 'src/a.ts': { count: 1, reason: 'todo, wip, xxx, later, legacy, temporarily' } };
    expect(compareAllowlist(new Map(), words, (file) => [file], 30).unexplained[0]).toMatch(/placeholder/);
  });

  it('a placeholder of the previous format from the frozen baseline is not "the same reason"', () => {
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
 * "Applied everywhere" as a list: every place where a gate judges a reason answers
 * "unexplained" on the same reason on two entries.
 */
describe('the same reason is unexplained in every gate with reasons', () => {
  const SHARED = 'this path is outside the build until removal, the code is never executed';
  const LONG_SHARED =
    'The previous version of the application does not read or write the object: production measurement and schema review.';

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

  it('destructiveMigrations: entries of different migrations with one reason', () => {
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
