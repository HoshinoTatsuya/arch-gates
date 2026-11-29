import { deepFreeze } from '../../deep-freeze';

/** Dictionaries for parsing a jest call. */
export const JEST_INVOCATION = {
  /** Names of the jest configuration file at the package root. */
  configs: [
    'jest.config.js',
    'jest.config.cjs',
    'jest.config.mjs',
    'jest.config.ts',
    'jest.config.mts',
    'jest.config.cts',
    'jest.config.json',
  ] as readonly string[],
  /**
   * Environment variables of the group runner and their ceilings: `workers` is the rule's
   * worker limit, `groupTests` is the limit of tests in a group. `JEST_GROUP_WORKERS=16
   * jest-groups …` starts 16 workers per group — the same full run on
   * all cores, only in parts.
   */
  groupEnv: { JEST_GROUP_WORKERS: 'workers', JEST_GROUP_MAX_TESTS: 'groupTests' } as Readonly<
    Record<string, 'workers' | 'groupTests'>
  >,
  /**
   * Selection patterns that narrow the run: positional ones and `--testPathPatterns`.
   * `--testNamePattern`/`-t` does NOT belong here: it filters test names, but
   * loads and executes every file of the suite — by load it is a full run.
   */
  pathPatternOptions: ['testPathPatterns', 'testPathPattern'] as readonly string[],
  /** Canonical names of flags with which jest does not run tests. */
  nonRunningOptions: ['version', 'help', 'listTests', 'clearCache', 'showConfig'] as readonly string[],
  /**
   * Where to look for test files to check whether a pattern narrows the selection:
   * the names jest takes by default, and `*.db-spec.ts`-like ones.
   */
  testFile: /(?:^|\/)__tests__\/|[.-](?:spec|test)\.[cm]?[jt]sx?$/,
};

deepFreeze(JEST_INVOCATION);
