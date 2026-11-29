import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { listDockerContextFiles } from './list-docker-context-files';

/**
 * Enumeration of the build context, on which the gate "only files from the git index go into
 * the context" stands. Its defect is silent: a file that docker lets in but
 * the parser does not is not checked, and the gate is green on a leak.
 *
 * The expectations below are not a retelling of the documentation but the answers of real docker
 * (BuildKit, `COPY . /ctx` + `find`) to the same form of rules. The least obvious is
 * the third case: an exception after `**\/dist` returns a file from deep inside `dist`,
 * although `**\/dist` matches its parent.
 */
describe('enumeration of docker context files', () => {
  let root: string;

  const file = (path: string): void => {
    const full = join(root, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, 'x');
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'docker-context-'));
    for (const path of [
      'package.json',
      'secret.env',
      'src/app.ts',
      'src/nested/app.ts',
      'src/dist/bundle.js',
      'src/dist/lib/tsconfig.json',
      'src/nested/node_modules/dep/index.js',
      'scripts/verify-boot.sh',
      'scripts/run.sh',
      'node_modules/dep/index.js',
      'docs/readme.md',
      'docs/dist/lib/tsconfig.json',
    ]) {
      file(path);
    }
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('deny by default, directory allowances and repeated denies', () => {
    const files = listDockerContextFiles(
      root,
      ['# comment', '*', '', '!package.json', '!/src', '!scripts', '**/node_modules', '**/dist'].join('\n'),
    );

    expect(files).toEqual([
      'package.json',
      'scripts/run.sh',
      'scripts/verify-boot.sh',
      'src/app.ts',
      'src/nested/app.ts',
    ]);
  });

  it('the last match wins: a deny above an allowance has no effect', () => {
    const files = listDockerContextFiles(root, ['*', '**/node_modules', '!src'].join('\n'));

    expect(files).toContain('src/nested/node_modules/dep/index.js');
    expect(files).not.toContain('node_modules/dep/index.js');
  });

  it('an exception after a directory deny returns a file from deep inside it', () => {
    const files = listDockerContextFiles(root, ['*', '!src', '**/dist', '!**/tsconfig*.json'].join('\n'));

    expect(files).toContain('src/dist/lib/tsconfig.json');
    expect(files).not.toContain('src/dist/bundle.js');
  });

  it('`?` and `*` do not cross `/`, `**` crosses any number of levels', () => {
    const files = listDockerContextFiles(
      root,
      ['*', '!scripts/verify-?oot.sh', '!s*/app.ts', '!**/index.js'].join('\n'),
    );

    expect(files).toEqual([
      'node_modules/dep/index.js',
      'scripts/verify-boot.sh',
      'src/app.ts',
      'src/nested/node_modules/dep/index.js',
    ]);
  });

  it('a deny skipped on an already excluded directory does not apply to its depth', () => {
    // A naive "last match with the path or a parent" would exclude both
    // files: `**/dist` is last and matches their parent. BuildKit
    // does not check `**/dist` on a directory already excluded by `*`, and
    // records "did not match" for it: from there on the rule judges only the path itself.
    const files = listDockerContextFiles(root, ['*', '!**/tsconfig*.json', '**/dist'].join('\n'));

    expect(files).toEqual(['docs/dist/lib/tsconfig.json', 'src/dist/lib/tsconfig.json']);
  });

  /**
   * Character classes follow moby/patternmatcher: `[` and `]` go into RE2 as is,
   * the syntax is checked by `filepath.Match`. The fixture has both matching and
   * non-matching names: removing the parser (a class as a literal or a refusal) goes red.
   */
  it('character class: a range, an enumeration, negation with ^', () => {
    for (const path of ['src/a1.ts', 'src/b2.ts', 'src/c3.ts', 'src/!x.ts', 'src/yx.ts']) {
      file(path);
    }
    expect(listDockerContextFiles(root, ['*', '!src/[ab][0-9].ts'].join('\n'))).toEqual([
      'src/a1.ts',
      'src/b2.ts',
    ]);
    expect(listDockerContextFiles(root, ['*', '!src/[^ab]?.ts'].join('\n'))).toEqual([
      'src/!x.ts',
      'src/c3.ts',
      'src/yx.ts',
    ]);
  });

  it('`[!…]` in docker is not a negation but a class with `!`; an escape inside a class is a character', () => {
    for (const path of ['src/!x.ts', 'src/ax.ts', 'src/yx.ts', 'src/]x.ts', 'src/-x.ts']) {
      file(path);
    }
    expect(listDockerContextFiles(root, ['*', '!src/[!a]x.ts'].join('\n'))).toEqual([
      'src/!x.ts',
      'src/ax.ts',
    ]);
    expect(listDockerContextFiles(root, ['*', '!src/[\\]\\-]x.ts'].join('\n'))).toEqual([
      'src/-x.ts',
      'src/]x.ts',
    ]);
  });

  it('a negated class also matches `/`, as in RE2, which docker judges with', () => {
    file('src/x.ts');
    expect(listDockerContextFiles(root, ['*', '!src[^a]x.ts'].join('\n'))).toEqual(['src/x.ts']);
  });

  it.each([
    ['empty class', '!src/[]x.ts'],
    // `filepath.Match` does not accept `]` and `-` in a character position; RE2 would accept them.
    ['leading `]` in a class', '!src/[]a]x.ts'],
    ['leading minus in a class', '!src/[-a]x.ts'],
    ['unclosed class', '!src/[ab'],
    ['minus in a character position', '!src/[a-]x.ts'],
    ['reversed range', '!src/[z-a]x.ts'],
    ['asterisk inside a class', '!src/[*]x.ts'],
    ['POSIX class', '!src/[[:alpha:]]x.ts'],
    ['letter escape in a class', '!src/[\\d]x.ts'],
    ['letter escape outside a class', '!src/\\dx.ts'],
  ])('%s is a parse refusal, not a silent literal', (_case, rule) => {
    expect(() => listDockerContextFiles(root, ['*', rule].join('\n'))).toThrow('.dockerignore');
  });

  /**
   * A root `!*.ts` cannot return anything from deep inside a directory: `*` does not
   * cross `/`. The former check (by the literal start of the pattern)
   * led the walk into `.git` and `node_modules`. A walk there shows up as a read failure:
   * a directory without read permission crashes the enumeration if it was entered.
   */
  it('a root `!*.ts` does not lead the walk into the excluded `.git` and `node_modules`', () => {
    file('root.ts');
    file('.git/objects/pack/x.ts');
    file('node_modules/dep/deep/y.ts');
    const locked = [join(root, '.git', 'objects'), join(root, 'node_modules', 'dep', 'deep')];
    for (const dir of locked) {
      chmodSync(dir, 0o000);
    }
    try {
      expect(listDockerContextFiles(root, ['*', '!*.ts', 'node_modules'].join('\n'))).toEqual(['root.ts']);
      // Control: an exception that CAN return a file from deep inside goes there.
      expect(() => listDockerContextFiles(root, ['*', '!**/*.ts'].join('\n'))).toThrow(/EACCES|permission/i);
    } finally {
      for (const dir of locked) {
        chmodSync(dir, 0o755);
      }
    }
    expect(listDockerContextFiles(root, ['*', '!**/*.ts'].join('\n'))).toEqual(
      expect.arrayContaining(['.git/objects/pack/x.ts', 'node_modules/dep/deep/y.ts', 'root.ts']),
    );
  });

  it('an exception with levels: the walk goes only into directories on its path', () => {
    file('vendor/keep/a.ts');
    file('vendor/other/b.ts');
    const other = join(root, 'vendor', 'other');
    chmodSync(other, 0o000);
    try {
      expect(listDockerContextFiles(root, ['*', '!vendor/k*/a.ts'].join('\n'))).toEqual(['vendor/keep/a.ts']);
    } finally {
      chmodSync(other, 0o755);
    }
  });
});
