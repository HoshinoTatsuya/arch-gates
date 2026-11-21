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
      'package.json › scripts.t: полный набор jest мимо jest-groups',
      'check.sh:4: команда не разобрана',
    ],
  },
  { rule: 'sessionSettings', violations: ['src/db.ts:12: сессионный «SET x = 1»', 'вид «x» обязателен'] },
  { rule: 'orphanSnapshots', violations: [] },
];

describe('отчёты гейтов: место, SARIF, JUnit, только изменённое', () => {
  it.each([
    ['src/db.ts:12: текст', { file: 'src/db.ts', line: 12 }],
    ['package.json › scripts.t: текст', { file: 'package.json', line: null }],
    ['Dockerfile: стадия #1: Node 22', { file: 'Dockerfile', line: null }],
    ['deploy/app.yaml: node:18: Node 18 < 24', { file: 'deploy/app.yaml', line: null }],
    ['src/lock.ts#LOCK_MS: не вычислено', { file: 'src/lock.ts', line: null }],
    ['вид «x» обязателен', { file: null, line: null }],
  ])('место %j', (violation, place) => {
    expect(violationLocation(violation)).toEqual({ ...place, message: violation });
  });

  it('SARIF: результат на нарушение с правилом и местом; правило без нарушений — в списке правил', () => {
    const sarif = toSarif(RUNS) as {
      runs: Array<{ tool: { driver: { rules: unknown[] } }; results: unknown[] }>;
    };
    const [run] = sarif.runs;
    expect(run?.tool.driver.rules).toHaveLength(3);
    expect(run?.results).toEqual([
      {
        ruleId: 'testsRunInGroups',
        level: 'error',
        message: { text: 'package.json › scripts.t: полный набор jest мимо jest-groups' },
        locations: [{ physicalLocation: { artifactLocation: { uri: 'package.json' } } }],
      },
      {
        ruleId: 'testsRunInGroups',
        level: 'error',
        message: { text: 'check.sh:4: команда не разобрана' },
        locations: [
          { physicalLocation: { artifactLocation: { uri: 'check.sh' }, region: { startLine: 4 } } },
        ],
      },
      {
        ruleId: 'sessionSettings',
        level: 'error',
        message: { text: 'src/db.ts:12: сессионный «SET x = 1»' },
        locations: [
          { physicalLocation: { artifactLocation: { uri: 'src/db.ts' }, region: { startLine: 12 } } },
        ],
      },
      { ruleId: 'sessionSettings', level: 'error', message: { text: 'вид «x» обязателен' } },
    ]);
  });

  it('JUnit: нарушение — failure; правило без нарушений — проходящий testcase; текст экранирован', () => {
    const xml = toJUnit(RUNS);
    expect(xml).toContain('<testsuites name="arch-gates" failures="4">');
    expect(xml).toContain(
      '<testsuite name="orphanSnapshots" tests="1" failures="0">\n    <testcase classname="orphanSnapshots" name="нарушений нет"/>\n  </testsuite>',
    );
    expect(xml).toContain('name="src/db.ts:12: сессионный «SET x = 1»"><failure');
    expect(toJUnit([{ rule: 'r', violations: ['a < b & "c"'] }])).toContain('a &lt; b &amp; &quot;c&quot;');
    expect(xml.match(/<failure /g)).toHaveLength(4);
  });

  it('только изменённое: нарушение в неизменённом файле уходит, без места — остаётся', () => {
    expect(onlyChanged(RUNS, ['src/db.ts']).map((run) => run.violations)).toEqual([
      [],
      ['src/db.ts:12: сессионный «SET x = 1»', 'вид «x» обязателен'],
      [],
    ]);
  });

  it('изменённые файлы: коммиты ветки, рабочее дерево, новые; удалённые и игнорируемые — нет; нет base — отказ', () => {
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
