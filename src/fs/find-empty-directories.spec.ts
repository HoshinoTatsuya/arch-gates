import { mkdirSync, mkdtempSync, type PathLike, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { findEmptyDirectories } from './find-empty-directories';

/**
 * The walk behind the gate "no empty directories in src". Its defect
 * is silent: a skipped directory is simply not checked, and the gate stays
 * green on a tree with a leftover.
 *
 * The fixture tree lives in a temporary directory, not in src: an empty directory
 * created inside src during the run would crash the gate itself and the gates of neighbouring
 * agents.
 */
describe('finding empty directories', () => {
  describe('fixture tree', () => {
    let root: string;
    let paths: string[];

    beforeAll(() => {
      root = mkdtempSync(join(tmpdir(), 'arch-empty-'));

      const dir = (relativePath: string): string => {
        const path = join(root, relativePath);
        mkdirSync(path, { recursive: true });
        return path;
      };
      const file = (relativePath: string): void => {
        const path = join(root, relativePath);
        mkdirSync(join(path, '..'), { recursive: true });
        writeFileSync(path, 'export const value = 1;\n');
      };

      // A live context layout and its EMPTY copy next to it: exactly the case
      // the gate was written for.
      file('modules/analysis/presentation/dto.ts');
      dir('modules/analysis/controllers/dtos');
      dir('modules/analysis/controllers/presenters');

      // An empty leaf next to a live directory.
      const domain = dir('modules/host/domain');
      file('modules/host/domain/entity.ts');
      dir('modules/host/presentation');

      // An empty directory inside node_modules is not our finding, and
      // node_modules itself makes the parent non-empty.
      dir('vendor/node_modules/.pnpm');

      // OS junk and the "keep the directory" marker do not count as content; next to them,
      // a directory with a real file (control: the rule does not swallow everything).
      dir('modules/legacy/mappers');
      writeFileSync(join(root, 'modules/legacy/mappers/.DS_Store'), '');
      dir('modules/legacy/kept');
      writeFileSync(join(root, 'modules/legacy/kept/.gitkeep'), '');
      file('modules/legacy/live/index.ts');

      // A link to a directory is content of the parent, not a reason to go inside.
      dir('links');
      symlinkSync(domain, join(root, 'links', 'to-domain'));

      paths = findEmptyDirectories(root).violations.map((violation) => violation.path);
    });

    afterAll(() => {
      rmSync(root, { recursive: true, force: true });
    });

    it('an empty leaf is named', () => {
      expect(paths).toContain('modules/host/presentation');
    });

    it('a directory of only empty directories is named ITSELF, and its leaves are not', () => {
      expect(paths).toContain('modules/analysis/controllers');
      expect(paths).not.toContain('modules/analysis/controllers/dtos');
    });

    it('node_modules is not judged, but fills the parent', () => {
      expect(paths).not.toContain('vendor');
      expect(paths.filter((path) => path.includes('node_modules'))).toEqual([]);
    });

    it('a symbolic link to a directory is content of the parent', () => {
      expect(paths).not.toContain('links');
    });

    it('no other findings', () => {
      // The assertion "the needed one is there" is green on output where
      // something extra is added to it, so the list is compared as a whole.
      expect([...paths].sort()).toEqual([
        'modules/analysis/controllers',
        'modules/host/presentation',
        'modules/legacy/kept',
        'modules/legacy/mappers',
      ]);
    });

    it('the counter of visited directories did not degenerate', () => {
      // The gate's own check "the sample did not degenerate" relies on it: if
      // the counter lies, so does that check.
      expect(findEmptyDirectories(root).visited).toBe(16);
    });
  });

  it('an empty walk root is named itself: in the loop over children there is no one to name it', () => {
    const root = mkdtempSync(join(tmpdir(), 'arch-empty-'));

    try {
      expect(findEmptyDirectories(root).violations).toEqual([
        { path: '.', reason: 'empty directory: no files in the subtree' },
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  describe('directory is not readable', () => {
    it('a non-existent root is a VIOLATION, not an empty list of findings', () => {
      const { violations } = findEmptyDirectories(join(tmpdir(), 'arch-empty-no-such-dir'));

      expect(violations).toHaveLength(1);
      expect(violations[0]?.reason).toMatch(/^directory is not readable: /);
    });

    it('an unreadable directory is named itself, and its parent is NOT named empty', () => {
      // The read failure is faked with a spy: chmod 000 forbids nothing to root,
      // and CI tests run as root, so with a live chmod the check would be
      // green because "the mutation did not apply".
      const root = mkdtempSync(join(tmpdir(), 'arch-empty-'));
      const blocked = join(root, 'parent', 'blocked');
      mkdirSync(blocked, { recursive: true });

      // The real implementation is taken BEFORE the replacement: the named import of readdirSync
      // in the walk compiles into an access to the same module property,
      // so a call from the replacement would go into infinite recursion.
      // The REAL module object is replaced: `import * as fs` compiles into
      // a copy with non-configurable properties, and spyOn on it fails with
      // "Cannot redefine property", so the check would check nothing.
      const nodeFs = jest.requireActual<typeof import('node:fs')>('node:fs');
      const original = nodeFs.readdirSync;
      // Cast to the type of the function itself: readdirSync has eight overloads, and
      // spyOn picks one; the replacement is written for the whole set, not for it.
      const fake = ((path: PathLike, options: { withFileTypes: true }) => {
        if (String(path) === blocked) {
          throw new Error(`EACCES: permission denied, scandir '${String(path)}'`);
        }
        return original(path as string, options);
      }) as typeof nodeFs.readdirSync;
      const spy = jest.spyOn(nodeFs, 'readdirSync').mockImplementation(fake);

      try {
        const paths = findEmptyDirectories(root).violations.map((v) => v.path);

        // The parent contains ONLY the unreadable directory: naming it empty
        // would give a second, false finding and drown the real cause.
        expect(paths).toEqual(['parent/blocked']);
      } finally {
        spy.mockRestore();
        rmSync(root, { recursive: true, force: true });
      }
    });
  });
});
