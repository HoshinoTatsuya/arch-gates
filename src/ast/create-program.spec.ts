import { utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  checkHandBuiltErrorControl,
  HAND_BUILT_ERROR_CONTROL_SITES,
} from '../rules/check-hand-built-error-control';
import { fixtureProject } from '../testing/fixture-project';
import { asTsProgram } from './as-ts-program';
import { createProgram as createTypeProgram } from './create-program';

/** A program of the package compiler: the spec reads its methods that the public `TypeProgram` lacks. */
const createProgram = (...args: Parameters<typeof createTypeProgram>) =>
  asTsProgram(createTypeProgram(...args));

const TSCONFIG = JSON.stringify({
  compilerOptions: { strict: true, target: 'es2022', module: 'commonjs', lib: ['es2022'], outDir: 'dist' },
  include: ['src'],
});

describe('createProgram', () => {
  /**
   * Windows: a path from the root assembled by `join` comes with `\`, while the compiler
   * names files with `/`. A key in the OS form was not found: the control
   * example "did not get into the program", and the neighbouring virtual file did not resolve.
   */
  it('virtual files with Windows-style paths: found, the neighbouring import resolves', () => {
    // The control example builds a URL: it needs lib dom, like projects that have one.
    const project = fixtureProject({
      'tsconfig.build.json': TSCONFIG.replace('es2022"]', 'es2022", "dom"]'),
      'src/a.ts': 'export const a = 1;\n',
    });
    try {
      const program = createProgram(
        { root: project.root },
        'tsconfig.build.json',
        new Map([
          ['src\\virtual\\main.ts', "import { b } from './b';\nexport const main: number = b;\n"],
          ['src\\virtual\\b.ts', 'export const b = 2;\n'],
        ]),
      );
      const main = program.getSourceFile(`${project.root}/src/virtual/main.ts`);
      expect(main).toBeDefined();
      expect(program.getSemanticDiagnostics(main)).toEqual([]);
      const control = checkHandBuiltErrorControl(
        { root: project.root },
        'src\\arch-gates-control\\hand-built-errors.ts',
      );
      expect(control.diagnostics).toEqual([]);
      expect(control.sites).toEqual(HAND_BUILT_ERROR_CONTROL_SITES);
    } finally {
      project.cleanup();
    }
  });

  describe('process cache by root and tsconfig', () => {
    const project = fixtureProject({
      'tsconfig.build.json': TSCONFIG,
      'src/a.ts': 'export const a = 1;\n',
    });
    afterAll(() => project.cleanup());
    const config = { root: project.root };
    const file = (path: string, text: string, secondsAgo = 0): void => {
      writeFileSync(join(project.root, path), text);
      // The timestamp is moved explicitly: two changes in a row within one
      // millisecond are indistinguishable by mtime, and the size could match.
      const at = new Date(Date.UTC(2026, 0, 1) + secondsAgo * 1000);
      utimesSync(join(project.root, path), at, at);
    };

    it('the same program while nothing changed', () => {
      expect(createProgram(config)).toBe(createProgram(config));
    });

    it('a changed file gives a new program with the new text', () => {
      const before = createProgram(config);
      file('src/a.ts', 'export const a = 22;\n', 7);
      const after = createProgram(config);
      expect(after).not.toBe(before);
      expect(after.getSourceFile(`${project.root}/src/a.ts`)?.text).toBe('export const a = 22;\n');
    });

    it('a new root file gives a new program', () => {
      const before = createProgram(config);
      file('src/b.ts', 'export const b = 1;\n', 9);
      const after = createProgram(config);
      expect(after).not.toBe(before);
      expect(after.getSourceFile(`${project.root}/src/b.ts`)).toBeDefined();
    });

    it('another tsconfig of the same root gets its own program', () => {
      file('tsconfig.other.json', TSCONFIG.replace('es2022"]', 'es2022", "dom"]'), 11);
      expect(createProgram(config, 'tsconfig.other.json')).not.toBe(createProgram(config));
    });

    it('a program with a virtual file takes the parsed libs from the tree program', () => {
      const tree = createProgram(config);
      const virtual = createProgram(config, 'tsconfig.build.json', new Map([['src/v.ts', 'export {};\n']]));
      const lib = tree.getSourceFiles().find((sourceFile) => tree.isSourceFileDefaultLibrary(sourceFile));
      expect(lib).toBeDefined();
      expect(virtual.getSourceFile(lib?.fileName ?? '')).toBe(lib);
      expect(virtual).not.toBe(tree);
    });

    /** Audit of 15.11.2026: 4 programs of ~0.9 GB in one worker; the ceiling is one. */
    it('the cache holds one program: a program of another root evicts the previous one', () => {
      const first = createProgram(config);
      expect(createProgram(config)).toBe(first);
      const others = [1].map(() => fixtureProject({ 'tsconfig.build.json': TSCONFIG, 'src/x.ts': '' }));
      try {
        for (const other of others) {
          createProgram({ root: other.root });
        }
        expect(createProgram(config)).not.toBe(first);
      } finally {
        for (const other of others) {
          other.cleanup();
        }
      }
    });
  });
});
