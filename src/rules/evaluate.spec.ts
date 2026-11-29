import { execFileSync } from 'node:child_process';

import { listSourceFiles } from '../files/list-source-files';
import { normalizeAllowlist } from '../ratchet/normalize-allowlist';
import { fixtureProject } from '../testing/fixture-project';
import { evaluateEmptyDirectories } from './evaluate-empty-directories';
import { evaluateOneDeclarationPerFile } from './evaluate-one-declaration-per-file';
import { evaluateTypeCheckSuppressions } from './evaluate-type-check-suppressions';
import { evaluateWallClockInSpecs } from './evaluate-wall-clock-in-specs';
import { isProductionFile, isSpecFile } from './is-production-file';

/**
 * Each fixture carries BOTH an allowed AND a forbidden case: a gate that was
 * shown only a clean tree is green with any implementation.
 */
describe('evaluate*: rules on a fixture project', () => {
  const project = fixtureProject({
    'src/one.ts': 'export class One {}\n',
    'src/two.ts': 'export class A {}\nexport const b = 1;\n',
    'src/three.ts': 'const x = 1;\nexport default { x };\n',
    'src/reexport.ts': "import { One } from './one';\nexport default One;\n",
    'src/package/vendored.ts': 'export const a = 1;\nexport const b = 2;\n',
    'src/deep/package/kept.ts': 'export const a = 1;\nexport const b = 2;\n',
    'src/node_modules/dep/index.ts': 'export const a = 1;\nexport const b = 2;\n',
    'src/types.d.ts': 'declare const a: 1;\ndeclare const b: 2;\n',
    'src/timing.spec.ts':
      "const started = Date.now();\nit('x', () => expect(Date.now() - started).toBeLessThan(5));\n",
    'src/clean.spec.ts': "it('x', () => expect(new Date(0).getTime()).toBe(0));\n",
    'src/fixture-time.spec.ts':
      "const row = { createdAt: new Date() };\nit('x', () => expect(row).toBeDefined());\n",
    'src/empty/nested': null,
    'src/full/file.ts': 'export const only = 1;\n',
    // The directive is assembled from parts: as a whole it would be a finding of the gate in this very spec.
    'src/suppressed.ts': `// @ts-${'ignore'}\nexport const s: number = "x" as never;\n`,
    'src/allowed.ts': '// @ts-expect-error — the type rejects the value\nexport const t: number = "x";\n',
    'tsconfig.json': JSON.stringify({ compilerOptions: { strict: true }, include: ['src'] }),
  });
  const config = { root: project.root, excludeDirs: ['src/package'] };
  afterAll(() => project.cleanup());

  it('the sample: .ts without .d.ts and node_modules; the exclusion is by PATH, not by directory name', () => {
    const files = listSourceFiles(config);
    expect(files).toContain('src/deep/package/kept.ts');
    expect(files).not.toContain('src/package/vendored.ts');
    expect(files).not.toContain('src/node_modules/dep/index.ts');
    expect(files).not.toContain('src/types.d.ts');
  });

  /** Audit 15.11.2026: `./src/package/` was excluded in the empty directory walk and judged in the sample. */
  it('excludeDirs in any notation (`./`, a trailing `/`) is the same directory as without them', () => {
    expect(listSourceFiles({ ...config, excludeDirs: ['./src/package/'] })).toEqual(listSourceFiles(config));
    expect(listSourceFiles({ ...config, excludeDirs: [] })).toContain('src/package/vendored.ts');
  });

  /** Audit 15.11.2026: the file system sample judged codegen and `dist`, which are not in git. */
  it('selection git: the ignored is not judged, the untracked is judged; outside git it is a refusal', () => {
    const layout = fixtureProject({
      '.gitignore': 'src/generated/\n',
      'src/a.ts': 'export const a = 1;\n',
      'src/new.ts': 'export const n = 1;\n',
      'src/generated/client.ts': 'export const g = 1;\n',
    });
    try {
      expect(() => listSourceFiles({ root: layout.root, selection: 'git' })).toThrow(
        /there is no git work tree/,
      );
      execFileSync('git', ['init', '-q'], { cwd: layout.root });
      execFileSync('git', ['add', 'src/a.ts', '.gitignore'], { cwd: layout.root });
      expect(listSourceFiles({ root: layout.root, selection: 'git' })).toEqual(['src/a.ts', 'src/new.ts']);
      expect(listSourceFiles({ root: layout.root })).toEqual([
        'src/a.ts',
        'src/generated/client.ts',
        'src/new.ts',
      ]);
    } finally {
      layout.cleanup();
    }
  });

  it('a source directory that does not exist is a refusal, not an empty sample', () => {
    expect(() => listSourceFiles({ ...config, sourceRoots: ['scr'] })).toThrow('scr');
  });

  it('specs and production code are told apart by the suffix', () => {
    expect(['a.spec.ts', 'a.db-spec.ts', 'a.redis.spec.ts', 'a.e2e-spec.ts'].every(isSpecFile)).toBe(true);
    expect(['a.ts', 'spec-helper.ts', 'a.specs.ts'].every(isProductionFile)).toBe(true);
  });

  describe('one file — one entity', () => {
    it('finds two entities and export default of an expression; a re-export of a name is not an entity', () => {
      const result = evaluateOneDeclarationPerFile(config, {});
      expect(result.violations).toEqual([
        'src/deep/package/kept.ts: const:a, const:b',
        'src/three.ts: const:x, default:ObjectLiteralExpression',
        'src/two.ts: class:A, const:b',
      ]);
      expect(result.sampleSize).toBeGreaterThan(5);
    });

    it('an allowance covers a file; a stale and an unexplained one are named', () => {
      const result = evaluateOneDeclarationPerFile(
        config,
        normalizeAllowlist(
          {
            'src/two.ts': 2,
            'src/three.ts': { count: 2, reason: 'a client from an expression: the default export object' },
            'src/deep/package/kept.ts': { count: 2, reason: ' ' },
            'src/one.ts': 2,
          },
          { 'src/two.ts': 2, 'src/one.ts': 2 },
        ),
      );
      expect(result.violations).toEqual([]);
      expect(result.stale).toEqual(['src/one.ts: allowed 2, found 0']);
      expect(result.unexplained).toEqual(['src/deep/package/kept.ts']);
    });

    it('allowed fewer than found is a violation', () => {
      const result = evaluateOneDeclarationPerFile(config, normalizeAllowlist({ 'src/two.ts': 1 }));
      expect(result.violations).toContain('src/two.ts: class:A, const:b');
    });
  });

  describe('specs without the wall clock', () => {
    it('a measurement is found, a fixture with an instant is not; production code is not judged', () => {
      const result = evaluateWallClockInSpecs(config, {});
      expect(result.violations).toEqual(['src/timing.spec.ts:2: Date.now() - started']);
      expect(result.sampleSize).toBe(3);
    });

    it('an allowance with a reason covers a measurement', () => {
      const result = evaluateWallClockInSpecs(config, {
        'src/timing.spec.ts': {
          count: 1,
          reason: 'an event from another process: a measurement of its delay',
        },
      });
      expect(result.violations).toEqual([]);
      expect(result.stale).toEqual([]);
    });
  });

  it('an empty directory is named by its TOP path, once', () => {
    const { violations, visited } = evaluateEmptyDirectories(config);
    expect(violations).toEqual(['src/empty — empty directory: no files in the subtree']);
    expect(visited).toBeGreaterThan(3);
  });

  /**
   * 0.5.0: `respectExcludeDirs` — an excluded directory is not walked here either, and
   * it fills its parent (like node_modules). The fixture has an empty directory both inside
   * the excluded `src/package` and outside it: removing the skip colours the first one,
   * removing the option never colours the second.
   */
  it('respectExcludeDirs: an empty one inside excludeDirs is not judged, outside it is; by default the previous answer', () => {
    const layout = fixtureProject({
      'src/a.ts': 'export const a = 1;\n',
      'src/package/client/empty': null,
      'src/vendor-only/package': null,
      'src/lone/empty': null,
      'lib/gen/empty': null,
      'lib/b.ts': 'export const b = 1;\n',
    });
    try {
      const base = {
        root: layout.root,
        sourceRoots: ['src', 'lib'],
        excludeDirs: ['src/package', './src/vendor-only/package/', 'lib/gen', 'other/x'],
      };
      expect(evaluateEmptyDirectories(base).violations).toEqual([
        'src/lone — empty directory: no files in the subtree',
        'src/package — empty directory: no files in the subtree',
        'src/vendor-only — empty directory: no files in the subtree',
        'lib/gen — empty directory: no files in the subtree',
      ]);
      expect(evaluateEmptyDirectories(base, { respectExcludeDirs: true }).violations).toEqual([
        'src/lone — empty directory: no files in the subtree',
      ]);
    } finally {
      layout.cleanup();
    }
  });

  it('type-check suppression: ts-ignore is found, ts-expect-error is allowed', () => {
    const { violations, filesByConfig } = evaluateTypeCheckSuppressions(config, ['tsconfig.json']);
    expect(violations).toEqual(['src/suppressed.ts:1']);
    expect(filesByConfig['tsconfig.json']).toContain('src/allowed.ts');
  });

  /**
   * External audit 14.11.2026: a file that the configuration names but that cannot be
   * read brought the gate down with a stack (ENOENT). Now it is a violation per file; a readable
   * file of the same configuration is judged as before.
   */
  it('a configuration file that was not read is a "not read" violation, not an exception', () => {
    const named = fixtureProject({
      'tsconfig.json': JSON.stringify({ files: ['src/gone.ts', 'src/kept.ts'] }),
      'src/kept.ts': `// ${['@ts', 'nocheck'].join('-')}\nexport const k = 1;\n`,
    });
    try {
      const { violations } = evaluateTypeCheckSuppressions({ root: named.root }, ['tsconfig.json']);
      expect(violations).toEqual(['src/gone.ts: type-check file not read (ENOENT)', 'src/kept.ts:1']);
    } finally {
      named.cleanup();
    }
  });

  it('an unreadable tsconfig is a refusal, not an empty sample', () => {
    expect(() => evaluateTypeCheckSuppressions(config, ['missing.json'])).toThrow();
  });

  /**
   * Audit 15.11.2026: `exclude` in tsconfig is a check suppression for a directory,
   * and the gate did not see it. A source outside all configurations is a finding; an allowance with
   * a reason lifts it; a stale and a short one are separate answers.
   */
  it('a source outside all tsconfigs is unchecked; an allowance with a reason, a stale and an unexplained one', () => {
    const layout = fixtureProject({
      'tsconfig.json': JSON.stringify({ include: ['src'], exclude: ['src/legacy', 'src/**/*.spec.ts'] }),
      'tsconfig.spec.json': JSON.stringify({ include: ['src/**/*.spec.ts'] }),
      'src/a.ts': 'export const a = 1;\n',
      'src/a.spec.ts': 'export const s = 1;\n',
      'src/legacy/old.ts': 'export const o = 1;\n',
      'src/legacy/older.ts': 'export const p = 1;\n',
      'src/gen/x.ts': 'export const x = 1;\n',
    });
    try {
      const root = { root: layout.root };
      expect(evaluateTypeCheckSuppressions(root, ['tsconfig.json']).uncovered).toEqual([
        'src/a.spec.ts',
        'src/legacy/old.ts',
        'src/legacy/older.ts',
      ]);
      expect(evaluateTypeCheckSuppressions(root, ['tsconfig.json', 'tsconfig.spec.json']).uncovered).toEqual([
        'src/legacy/old.ts',
        'src/legacy/older.ts',
      ]);
      const allowed = evaluateTypeCheckSuppressions(
        root,
        ['tsconfig.json', 'tsconfig.spec.json'],
        undefined,
        {
          allowUnchecked: {
            'src/legacy/': 'taken out of the build until removal, the code is not executed anywhere',
            'src/gone': 'the directory is deleted — the entry has nothing to hide, it is stale',
            'src/a.ts': 'short',
          },
        },
      );
      expect({
        uncovered: allowed.uncovered,
        stale: allowed.stale,
        unexplained: allowed.unexplained,
      }).toEqual({
        uncovered: [],
        stale: ['src/gone', 'src/a.ts'],
        unexplained: ['src/a.ts'],
      });
    } finally {
      layout.cleanup();
    }
  });

  it('a tsconfig with a parse error is a refusal for the type-check sample too (as for the gate program)', () => {
    const broken = fixtureProject({
      'tsconfig.json': JSON.stringify({ compilerOptions: { strict: 'yes' }, include: ['src'] }),
      'src/a.ts': 'export const a = 1;\n',
    });
    try {
      expect(() => evaluateTypeCheckSuppressions({ root: broken.root }, ['tsconfig.json'])).toThrow(
        /tsconfig\.json parsed with errors/,
      );
    } finally {
      broken.cleanup();
    }
  });
});
