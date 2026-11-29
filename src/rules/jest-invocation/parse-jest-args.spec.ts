import { createRequire } from 'node:module';

import { parseShell } from '../../shell/parse-shell';
import type { ShellWord } from '../../shell/types/shell-word.type';
import { fixtureProject } from '../../testing/fixture-project';
import { JEST_CLI_OPTIONS } from './jest-cli-options.constant';
import { parseJestArgs } from './parse-jest-args';
import { readJestCliOptions } from './read-jest-cli-options';

const wordsOf = (text: string): readonly ShellWord[] => {
  const parsed = parseShell(`jest ${text}`);
  const [command] = parsed.ok ? parsed.commands : [];
  return command?.kind === 'simple' ? command.words.slice(1) : [];
};
const parse = (text: string) => parseJestArgs(wordsOf(text), JEST_CLI_OPTIONS);

describe('parseJestArgs: jest arguments as jest-cli yargs reads them', () => {
  it.each<[string, Record<string, readonly (string | null)[]>, readonly (string | null)[]]>([
    ['--bail 1', { bail: ['true'] }, ['1']],
    ['--bail=1', { bail: ['1'] }, []],
    ['--ci false src/a', { ci: ['false'] }, ['src/a']],
    ['--no-cache src/a', { cache: ['false'] }, ['src/a']],
    ['--max-workers=16', { maxWorkers: ['16'] }, []],
    ['--max-workers 16 a', { maxWorkers: ['16'] }, ['a']],
    ['-w16', { maxWorkers: ['16'] }, []],
    ['-w=16', { maxWorkers: ['16'] }, []],
    ['-iw4', { runInBand: ['true'], maxWorkers: ['4'] }, []],
    ['-ci', { config: [''], runInBand: ['true'] }, []],
    ['--env node a', { testEnvironment: ['node'] }, ['a']],
    ['--projects a b --ci c', { projects: ['a', 'b'], ci: ['true'] }, ['c']],
    ['--testPathPatterns "" x', { testPathPatterns: ['', 'x'] }, []],
    ['-t name src/a', { testNamePattern: ['name'] }, ['src/a']],
    ['--maxWorkers=$N "$F"', { maxWorkers: [null] }, [null]],
    ['-- --ci', {}, ['--ci']],
  ])('%j', (text, values, positional) => {
    expect(parse(text)).toEqual({ positional, values, problems: [] });
  });

  it.each([
    [
      '--frobnicate src/a',
      'jest flag --frobnicate is unknown, and the word after it (src/a) is its value or a path: not parsed',
    ],
    ['--frobnicate', 'jest flag --frobnicate is unknown: not parsed'],
    ['-q', 'jest flag -q (in -q) is unknown: not parsed'],
    ['--outputFile', 'jest flag --outputFile without a value'],
    ['-$X', 'jest flag -$X is set by a substitution: not parsed'],
  ])('not parsed: %j', (text, problem) => {
    expect(parse(text).problems).toEqual([problem]);
  });

  /**
   * A gate that checks itself against someone else's code must read that code: the flag snapshot is what
   * the installed jest-cli returns, and the project table is taken from the project's own jest.
   */
  it('the flag snapshot equals the yargsOptions of the installed jest-cli; the project table comes from its jest', () => {
    const fromJest = createRequire(require.resolve('jest/package.json'));
    const installed = (
      fromJest('jest-cli') as { yargsOptions: Record<string, { type?: string; alias?: string }> }
    ).yargsOptions;
    expect(
      Object.fromEntries(
        Object.entries(installed).map(([name, option]) => [
          name,
          {
            type: ['boolean', 'number', 'array'].includes(option.type ?? '') ? option.type : 'string',
            ...(option.alias === undefined ? {} : { alias: option.alias }),
          },
        ]),
      ),
    ).toEqual(JEST_CLI_OPTIONS);
    expect(Object.keys(JEST_CLI_OPTIONS).length).toBeGreaterThan(90);
    expect(readJestCliOptions(`${__dirname}/../../..`).source).toBe('project');
    const bare = fixtureProject({ 'package.json': '{}' });
    try {
      expect(readJestCliOptions(bare.root)).toEqual({ options: JEST_CLI_OPTIONS, source: 'snapshot' });
    } finally {
      bare.cleanup();
    }
  });
});
