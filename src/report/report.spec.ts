import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { fixtureProject } from '../testing/fixture-project';
import { changedFiles } from './changed-files';
import { onlyChanged } from './only-changed';
import { toJUnit } from './to-junit';
import { toSarif } from './to-sarif';
import { violationLocation } from './violation-location';

const RUNS = [
  {
    rule: 'testsRunInGroups',
    violations: [
      'package.json › scripts.t: a full jest suite bypassing jest-groups',
      'check.sh:4: command not parsed',
    ],
  },
  { rule: 'sessionSettings', violations: ['src/db.ts:12: session "SET x = 1"', 'the kind "x" is required'] },
  { rule: 'orphanSnapshots', violations: [] },
];

describe('gate reports: place, SARIF, JUnit, changed only', () => {
  it.each([
    ['src/db.ts:12: text', { file: 'src/db.ts', line: 12 }],
    ['package.json › scripts.t: text', { file: 'package.json', line: null }],
    ['Dockerfile: stage #1: Node 22', { file: 'Dockerfile', line: null }],
    ['deploy/app.yaml: node:18: Node 18 < 24', { file: 'deploy/app.yaml', line: null }],
    ['src/lock.ts#LOCK_MS: not evaluated', { file: 'src/lock.ts', line: null }],
    ['the kind "x" is required', { file: null, line: null }],
  ])('place %j', (violation, place) => {
    expect(violationLocation(violation)).toEqual({ ...place, message: violation });
  });

  it('SARIF: a result per violation with the rule and the place; a rule without violations is in the rule list', () => {
    const sarif = toSarif(RUNS) as {
      runs: Array<{ tool: { driver: { rules: unknown[] } }; results: unknown[] }>;
    };
    const [run] = sarif.runs;
    expect(run?.tool.driver.rules).toHaveLength(3);
    expect(run?.results).toEqual([
      {
        ruleId: 'testsRunInGroups',
        level: 'error',
        message: { text: 'package.json › scripts.t: a full jest suite bypassing jest-groups' },
        locations: [{ physicalLocation: { artifactLocation: { uri: 'package.json' } } }],
      },
      {
        ruleId: 'testsRunInGroups',
        level: 'error',
        message: { text: 'check.sh:4: command not parsed' },
        locations: [
          { physicalLocation: { artifactLocation: { uri: 'check.sh' }, region: { startLine: 4 } } },
        ],
      },
      {
        ruleId: 'sessionSettings',
        level: 'error',
        message: { text: 'src/db.ts:12: session "SET x = 1"' },
        locations: [
          { physicalLocation: { artifactLocation: { uri: 'src/db.ts' }, region: { startLine: 12 } } },
        ],
      },
      { ruleId: 'sessionSettings', level: 'error', message: { text: 'the kind "x" is required' } },
    ]);
  });

  it('JUnit: a violation is a failure; a rule without violations is a passing testcase; the text is escaped', () => {
    const xml = toJUnit(RUNS);
    expect(xml).toContain('<testsuites name="arch-gates" failures="4">');
    expect(xml).toContain(
      '<testsuite name="orphanSnapshots" tests="1" failures="0">\n    <testcase classname="orphanSnapshots" name="no violations"/>\n  </testsuite>',
    );
    expect(xml).toContain('name="src/db.ts:12: session &quot;SET x = 1&quot;"><failure');
    expect(toJUnit([{ rule: 'r', violations: ['a < b & "c"'] }])).toContain('a &lt; b &amp; &quot;c&quot;');
    expect(xml.match(/<failure /g)).toHaveLength(4);
  });

  it('changed only: a violation in an unchanged file goes away, one without a place stays', () => {
    expect(onlyChanged(RUNS, ['src/db.ts']).map((run) => run.violations)).toEqual([
      [],
      ['src/db.ts:12: session "SET x = 1"', 'the kind "x" is required'],
      [],
    ]);
  });

  it('changed files: branch commits, working tree, new ones; deleted and ignored ones are not; no base is a refusal', () => {
    const project = fixtureProject({
      'a.ts': '1',
      'b.ts': '1',
      'gone.ts': '1',
      '.gitignore': 'ignored.ts\n',
    });
    try {
      const git = (...args: string[]): void => {
        execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], {
          cwd: project.root,
          stdio: 'ignore',
        });
      };
      git('init', '-q', '-b', 'main');
      git('add', '.');
      git('commit', '-q', '-m', 'base');
      git('checkout', '-q', '-b', 'feature');
      writeFileSync(join(project.root, 'a.ts'), '2');
      git('commit', '-q', '-am', 'a');
      writeFileSync(join(project.root, 'b.ts'), '2');
      writeFileSync(join(project.root, 'new.ts'), '1');
      writeFileSync(join(project.root, 'ignored.ts'), '1');
      git('rm', '-q', 'gone.ts');
      expect(changedFiles(project.root, 'main')).toEqual(['a.ts', 'b.ts', 'new.ts']);
      expect(() => changedFiles(project.root, 'origin/main')).toThrow();
    } finally {
      project.cleanup();
    }
  });
});
