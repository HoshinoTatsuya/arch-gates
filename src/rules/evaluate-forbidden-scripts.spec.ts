import { isInsideGitWorkTree } from '../files/is-inside-git-work-tree';
import { initControlWorkTree } from '../self-check/init-control-work-tree';
import { fixtureProject } from '../testing/fixture-project';
import { evaluateForbiddenScripts } from './evaluate-forbidden-scripts';

/*
 * The forbidden text is built from code points, never written literally: this spec lives in a
 * repository that forbids Cyrillic outside README.ru.md, and a literal would be a finding of the
 * gate in the package itself.
 */
/** Cyrillic "privet" ("hello"): U+043F U+0440 U+0438 U+0432 U+0435 U+0442. */
const CYRILLIC = String.fromCodePoint(0x43f, 0x440, 0x438, 0x432, 0x435, 0x442);
/** Greek "alpha": U+03B1 U+03BB U+03C6 U+03B1. */
const GREEK = String.fromCodePoint(0x3b1, 0x3bb, 0x3c6, 0x3b1);

/** A fixture project that is its own git work tree; the files stay untracked. */
const repository = (files: Readonly<Record<string, string | null>>) => {
  const project = fixtureProject(files);
  initControlWorkTree(project.root);
  return project;
};

describe('evaluateForbiddenScripts: one human language except the declared translations', () => {
  it('a forbidden script outside the allowed files is a violation per line with its column; the allowed file passes', () => {
    const project = repository({
      'README.ru.md': `# ${CYRILLIC}\n`,
      'src/a.ts': `export const a = 1;\nexport const b = '${CYRILLIC}'; // ${CYRILLIC}\n`,
      'docs/greek.md': `alpha ${GREEK}\n`,
      'src/plain.ts': 'export const p = 1;\n',
    });
    try {
      expect(
        evaluateForbiddenScripts(
          { root: project.root },
          { scripts: ['Cyrillic'], allowFiles: ['README.ru.md'] },
        ),
      ).toEqual({
        checked: 3,
        binary: 0,
        violations: [`src/a.ts:2:19 — Cyrillic text: ${CYRILLIC}'; // ${CYRILLIC}`],
      });
      // Control: without the allowance the translation is a finding too.
      expect(evaluateForbiddenScripts({ root: project.root }, { scripts: ['Cyrillic'] }).violations).toEqual([
        `README.ru.md:1:3 — Cyrillic text: ${CYRILLIC}`,
        `src/a.ts:2:19 — Cyrillic text: ${CYRILLIC}'; // ${CYRILLIC}`,
      ]);
    } finally {
      project.cleanup();
    }
  });

  it('several scripts: a line is named by its first forbidden character, the output is sorted, the excerpt is cut', () => {
    const long = `${GREEK} ${CYRILLIC} ${'x'.repeat(60)}`;
    const project = repository({
      'z.md': `${long}\n`,
      'a.md': `ok\n  ${CYRILLIC} ${GREEK}\n`,
    });
    try {
      expect(
        evaluateForbiddenScripts({ root: project.root }, { scripts: ['Greek', 'Cyrillic'] }).violations,
      ).toEqual([
        `a.md:2:3 — Cyrillic text: ${CYRILLIC} ${GREEK}`,
        `z.md:1:1 — Greek text: ${[...long].slice(0, 40).join('')}…`,
      ]);
    } finally {
      project.cleanup();
    }
  });

  it('an allowance for a file that is not in the list is a stale allowance, including one under excludeDirs', () => {
    const project = repository({
      'README.ru.md': `${CYRILLIC}\n`,
      'vendor/README.ru.md': `${CYRILLIC}\n`,
      'src/a.ts': 'export const a = 1;\n',
    });
    try {
      expect(
        evaluateForbiddenScripts(
          { root: project.root, excludeDirs: ['./vendor/'] },
          { scripts: ['Cyrillic'], allowFiles: ['README.ru.md', 'docs/README.de.md', 'vendor/README.ru.md'] },
        ).violations,
      ).toEqual([
        'docs/README.de.md: listed in allowFiles, but there is no such repository file — a stale allowance',
        'vendor/README.ru.md: listed in allowFiles, but there is no such repository file — a stale allowance',
      ]);
    } finally {
      project.cleanup();
    }
  });

  it('a binary file is skipped and counted; ignored files and excludeDirs are not read', () => {
    const project = repository({
      '.gitignore': 'build/\n',
      'build/out.txt': `${CYRILLIC}\n`,
      'vendor/v.ts': `export const v = '${CYRILLIC}';\n`,
      'assets/blob.bin': `\0${CYRILLIC}\n`,
      'src/a.ts': 'export const a = 1;\n',
    });
    try {
      expect(
        evaluateForbiddenScripts({ root: project.root, excludeDirs: ['vendor'] }, { scripts: ['Cyrillic'] }),
      ).toEqual({ checked: 2, binary: 1, violations: [] });
      // Control: without the exclusion the vendored file is a finding.
      expect(evaluateForbiddenScripts({ root: project.root }, { scripts: ['Cyrillic'] }).violations).toEqual([
        `vendor/v.ts:1:19 — Cyrillic text: ${CYRILLIC}';`,
      ]);
    } finally {
      project.cleanup();
    }
  });

  it('outside a git work tree the rule fails with an explicit message instead of skipping', () => {
    const project = fixtureProject({ 'src/a.ts': `export const a = '${CYRILLIC}';\n` });
    try {
      // Precondition: a temporary directory inside someone's work tree would prove nothing.
      expect(isInsideGitWorkTree(project.root)).toBe(false);
      expect(evaluateForbiddenScripts({ root: project.root }, { scripts: ['Cyrillic'] })).toEqual({
        checked: 0,
        binary: 0,
        violations: [
          `${project.root}: not a git work tree — the repository file list cannot be taken, so nothing was checked`,
        ],
      });
    } finally {
      project.cleanup();
    }
  });

  it('an empty, unknown or malformed scripts list is a refusal, not "nothing is forbidden"', () => {
    const project = repository({ 'src/a.ts': 'export const a = 1;\n' });
    try {
      const config = { root: project.root };
      expect(() => evaluateForbiddenScripts(config, { scripts: [] })).toThrow(/the scripts list is empty/);
      expect(() => evaluateForbiddenScripts(config, { scripts: ['Klingon'] })).toThrow(SyntaxError);
      expect(() => evaluateForbiddenScripts(config, { scripts: ['Latin}|x'] })).toThrow(
        /"Latin\}\|x" is not a Unicode script name/,
      );
      // Control: a valid name on the same project answers.
      expect(evaluateForbiddenScripts(config, { scripts: ['Cyrillic'] }).violations).toEqual([]);
    } finally {
      project.cleanup();
    }
  });
});
