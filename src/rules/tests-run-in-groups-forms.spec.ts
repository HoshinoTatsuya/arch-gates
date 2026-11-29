import { fixtureProject } from '../testing/fixture-project';
import { evaluateTestsRunInGroups } from './evaluate-tests-run-in-groups';

/**
 * Forms of a jest call that word-based parsing judged wrongly (audit 15.11.2026:
 * a probe of 24 forms and the parsing of `testsRunInGroups`). Each one has its own verdict;
 * next to them are the allowed neighbouring forms of the same grammar, otherwise removing the check
 * would change nothing. The jest configuration is limited (`maxWorkers: 2`): each
 * finding below is about the call itself.
 */
describe('testsRunInGroups: call forms and their verdicts', () => {
  const where = 'package.json › scripts.t';
  const full = `${where}: a full jest suite bypassing jest-groups`;
  const wide = `${where}: jest without --maxWorkers≤2`;
  const projects: Array<{ cleanup(): void }> = [];
  afterAll(() => {
    for (const project of projects) {
      project.cleanup();
    }
  });
  const judge = (script: string) => {
    const project = fixtureProject({
      'package.json': JSON.stringify({ scripts: { t: script }, jest: { maxWorkers: 2 } }),
    });
    projects.push(project);
    const result = evaluateTestsRunInGroups({ root: project.root }, { hooks: [] });
    return { violations: result.violations, found: result.sampleSize, grouped: result.grouped };
  };

  it.each<[string, string, readonly string[], number, number]>([
    // H2: the word jest-groups in an argument is not a call of the runner.
    ['the word jest-groups in a report path', 'jest --outputFile=reports/jest-groups', [full], 1, 0],
    ['the word jest-groups in a test name', 'jest -t jest-groups', [full], 1, 0],
    // Bypasses from the probe: found was 0.
    ['sh -c in single quotes', "sh -c 'jest --maxWorkers=16'", [full, wide], 1, 0],
    ['bash -c in double quotes', 'bash -c "jest"', [full], 1, 0],
    ['node <path to bin/jest.js>', 'node node_modules/jest/bin/jest.js', [full], 1, 0],
    [
      'node with flags before the script',
      'node --experimental-vm-modules node_modules/jest/bin/jest.js',
      [full],
      1,
      0,
    ],
    ['node <.bin/jest>', 'node node_modules/.bin/jest', [full], 1, 0],
    ['a subshell', '(cd . && jest)', [full], 1, 0],
    ['a substitution $(…)', 'echo $(jest)', [full], 1, 0],
    ['backquotes', 'echo `jest`', [full], 1, 0],
    ['jest.cmd', 'jest.cmd', [full], 1, 0],
    ['a group { …; }', '{ jest; }', [full], 1, 0],
    ['bash <<EOF', "bash <<'EOF'\njest\nEOF\n", [full], 1, 0],
    ['eval', 'eval jest --ci', [full], 1, 0],
    ['concurrently', 'concurrently "jest" "tsc -w"', [full], 1, 0],
    ['xargs', 'git diff --name-only | xargs jest', [full], 1, 0],
    ['cross-env', 'cross-env CI=1 jest', [full], 1, 0],
    ['pnpm jest', 'pnpm jest', [full], 1, 0],
    ['yarn run jest', 'yarn run jest', [full], 1, 0],
    ['npm exec --', 'npm exec -- jest', [full], 1, 0],
    // A program by a substitution is "not parsed", not "no jest".
    [
      '$VAR in command position',
      'J=jest; $J',
      [`${where}: command not parsed — program set by a substitution $J ("$J")`],
      0,
      0,
    ],
    [
      'sh -c "$X"',
      'sh -c "$X"',
      [`${where}: command not parsed — sh -c: script set by a substitution "$X" ("sh -c "$X"")`],
      0,
      0,
    ],
    [
      'eval "$X"',
      'eval "$X"',
      [`${where}: command not parsed — eval: script set by a substitution ("eval "$X"")`],
      0,
      0,
    ],
    // P0: a full suite counted as a targeted run.
    ['--bail 1: the positional "1" names nothing', 'jest --bail 1', [full], 1, 0],
    ['--bail=1 is the same without confusion', 'jest --bail=1', [full], 1, 0],
    ['--testPathPatterns ""', 'jest --testPathPatterns ""', [full], 1, 0],
    ['--testPathPatterns "$F"', 'jest --testPathPatterns "$F"', [full], 1, 0],
    ['--testPathPatterns .', 'jest --testPathPatterns .', [full], 1, 0],
    ['-t . loads the whole suite', 'jest -t .', [full], 1, 0],
    ['-t with a path next to it is targeted', 'jest -t name src/a.spec.ts', [], 1, 0],
    ['--env node is a value, not a path', 'jest --env node', [full], 1, 0],
    ['--testMatch is a value', 'jest --testMatch "**/x.spec.ts"', [full], 1, 0],
    ['--projects a b are values', 'jest --projects a b', [full], 1, 0],
    ['--changedSince main is a value', 'jest --changedSince main', [full], 1, 0],
    // Workers in any notation.
    ['kebab-case --max-workers=16', 'jest src/a.spec.ts --max-workers=16', [wide], 1, 0],
    ['kebab-case --max-workers 16', 'jest src/a.spec.ts --max-workers 16', [wide], 1, 0],
    ['-w16', 'jest src/a.spec.ts -w16', [wide], 1, 0],
    ['-w=16', 'jest src/a.spec.ts -w=16', [wide], 1, 0],
    ['-w 2 is within the limit', 'jest src/a.spec.ts -w 2', [], 1, 0],
    ['--max-workers=2 is within the limit', 'jest src/a.spec.ts --max-workers=2', [], 1, 0],
    [
      'two --maxWorkers — the largest counts',
      'jest src/a.spec.ts --maxWorkers=2 --maxWorkers=8',
      [wide],
      1,
      0,
    ],
    ['--maxWorkers=$N', 'jest src/a.spec.ts --maxWorkers=$N', [wide], 1, 0],
    // The environment of the group runner.
    [
      'JEST_GROUP_WORKERS=16 before jest-groups',
      'JEST_GROUP_WORKERS=16 jest-groups -- jest',
      [`${where}: JEST_GROUP_WORKERS=16 before jest-groups is not an integer ≤2`],
      1,
      1,
    ],
    ['JEST_GROUP_WORKERS=1 is within the limit', 'JEST_GROUP_WORKERS=1 jest-groups -- jest', [], 1, 1],
    [
      'export JEST_GROUP_WORKERS earlier in the script',
      'export JEST_GROUP_WORKERS=8; jest-groups -- jest',
      [`${where}: JEST_GROUP_WORKERS=8 before jest-groups is not an integer ≤2`],
      1,
      1,
    ],
    [
      'env JEST_GROUP_MAX_TESTS=1000',
      'env JEST_GROUP_MAX_TESTS=1000 jest-groups -- jest',
      [`${where}: JEST_GROUP_MAX_TESTS=1000 before jest-groups is not an integer ≤300`],
      1,
      1,
    ],
    [
      'JEST_GROUP_WORKERS=$N',
      'JEST_GROUP_WORKERS=$N jest-groups -- jest',
      [`${where}: JEST_GROUP_WORKERS=$N before jest-groups is not an integer ≤2`],
      1,
      1,
    ],
    [
      'jest-groups -- jest --max-workers=16',
      'jest-groups --out r.json -- node_modules/.bin/jest --max-workers=16',
      [`${where}: jest-groups -- jest with workers above 2`],
      1,
      1,
    ],
    // False positives of the previous word-based search are not a call.
    ['rm -rf …/jest', 'rm -rf node_modules/jest', [], 0, 0],
    ['pnpm add -D jest', 'pnpm add -D jest', [], 0, 0],
    ['echo jest', 'echo jest && printf jest', [], 0, 0],
    ['docker run … jest — another machine', 'docker run img jest', [], 0, 0],
    ['node -e — code, not a jest script', 'node -e "require(\'jest\')"', [], 0, 0],
    // An unknown flag is "not parsed".
    [
      'an unknown flag with a word after it',
      'jest --frobnicate src/a.spec.ts',
      [
        `${where}: jest flag --frobnicate is unknown, and the word after it (src/a.spec.ts) is its value or a path: not parsed`,
        full,
      ],
      1,
      0,
    ],
    // A script that does not parse is a violation, not "no jest".
    [
      'an unclosed quote',
      "jest 'src",
      [`${where}: script not parsed — unclosed single quote (line 1)`],
      0,
      0,
    ],
  ])('%s: %j', (_name, script, violations, found, grouped) => {
    expect(judge(script)).toEqual({ violations, found, grouped });
  });

  it('a pattern that every test of the project matches does not narrow the selection; one naming a part does', () => {
    const project = fixtureProject({
      'package.json': JSON.stringify({
        scripts: { all: 'jest spec', regex: "jest '\\.ts$'", one: 'jest users', dir: 'jest src/orders' },
        jest: { maxWorkers: 2 },
      }),
      'src/users/users.spec.ts': '',
      'src/orders/orders.spec.ts': '',
      'src/orders/lines.spec.ts': '',
      'node_modules/x/ignored.spec.ts': '',
    });
    projects.push(project);
    expect(evaluateTestsRunInGroups({ root: project.root }, { hooks: [] }).violations).toEqual([
      'package.json › scripts.all: a full jest suite bypassing jest-groups',
      'package.json › scripts.regex: a full jest suite bypassing jest-groups',
    ]);
  });

  it('a pattern that is not a regular expression is a violation', () => {
    expect(judge('jest "src/(a"').violations).toEqual([
      `${where}: jest selection pattern "src/(a" is not a regular expression`,
      full,
    ]);
  });

  it('a hook: the line of a command that is not parsed is named by its number', () => {
    const project = fixtureProject({
      'package.json': JSON.stringify({ jest: { maxWorkers: 2 } }),
      // biome-ignore lint/suspicious/noTemplateCurlyInString: this is shell script text, not a JS template
      'check.sh': '#!/usr/bin/env bash\nset -e\n"${BIN}/jest-groups" -- "${BIN}/jest"\n"$RUNNER" --ci\n',
    });
    projects.push(project);
    expect(evaluateTestsRunInGroups({ root: project.root }, { hooks: ['check.sh'] }).violations).toEqual([
      'check.sh:4: command not parsed — program set by a substitution "$RUNNER" (""$RUNNER" --ci")',
    ]);
  });
});
