import type * as Index from '../index';
import { fixtureProject } from '../testing/fixture-project';
import { asTsProgram } from './as-ts-program';
import { asTsSourceFile } from './as-ts-source-file';
import { loadTypescript } from './load-typescript';

const realRequire = (id: string): unknown => require(id);

/** The main entry of `typescript` 7.x (lib/version.cjs 7.0.2): it has no compiler JS API. */
const TYPESCRIPT_7_ENTRY = Object.freeze({ version: '7.0.2', versionMajorMinor: '7.0' });

const notFound = (id: string): never => {
  throw Object.assign(new Error(`Cannot find module '${id}'\nRequire stack: …`), {
    code: 'MODULE_NOT_FOUND',
  });
};

/** Loader: `typescript` as given, the rest is the real require (or "not found"). */
const loader =
  (typescript: unknown, typescript6: 'real' | 'absent') =>
  (id: string): unknown => {
    if (id === 'typescript') {
      return typescript === 'absent' ? notFound(id) : typescript;
    }
    return typescript6 === 'absent' ? notFound(id) : realRequire(id);
  };

describe('loadTypescript: a compiler with the JS API: the project one, otherwise @typescript/typescript6, otherwise a refusal', () => {
  it('the project TypeScript with the API (5.9) is used itself, not the fallback', () => {
    const engine = loadTypescript(loader(realRequire('typescript'), 'real'));
    expect([engine.module, engine.version, engine.api]).toEqual([
      'typescript',
      '5.9.3',
      realRequire('typescript'),
    ]);
  });

  it('TypeScript 7 (an entry without the API) gives @typescript/typescript6 with the 6.x API', () => {
    const engine = loadTypescript(loader(TYPESCRIPT_7_ENTRY, 'real'));
    expect([engine.module, engine.version, typeof engine.api.createSourceFile]).toEqual([
      '@typescript/typescript6',
      '6.0.3',
      'function',
    ]);
  });

  it('typescript not installed also gives @typescript/typescript6', () => {
    expect(loadTypescript(loader('absent', 'real')).module).toBe('@typescript/typescript6');
  });

  it('nobody has the API: a refusal naming both causes and what to install', () => {
    expect(() => loadTypescript(loader(TYPESCRIPT_7_ENTRY, 'absent'))).toThrow(
      "no TypeScript compiler with the JS API (createSourceFile, createProgram) to parse sources: typescript 7.0.2 has no compiler JS API; @typescript/typescript6 does not load (Cannot find module '@typescript/typescript6'). For TypeScript 7+ the API comes from the package @typescript/typescript6",
    );
    expect(() => loadTypescript(() => null)).toThrow(
      'typescript has no compiler JS API; @typescript/typescript6 has no compiler JS API.',
    );
  });

  it('half of the API (createSourceFile without createProgram) is not a compiler', () => {
    const half = { version: '9.0.0', createSourceFile: () => undefined };
    expect(loadTypescript(loader(half, 'real')).module).toBe('@typescript/typescript6');
  });
});

describe('package without a compiler: the import and the rules without TypeScript parsing work', () => {
  it('TypeScript 7 without @typescript/typescript6: empty directories are judged, parsing is a clear refusal', () => {
    const project = fixtureProject({ 'src/a.ts': 'export const a = 1;\n', 'src/empty': null });
    try {
      let verdict: unknown;
      jest.isolateModules(() => {
        jest.doMock('typescript', () => TYPESCRIPT_7_ENTRY);
        jest.doMock('@typescript/typescript6', () => notFound('@typescript/typescript6'));
        try {
          const api = require('../index') as typeof Index;
          const config = { root: project.root, ratchetFormatter: 'none' as const };
          verdict = {
            empty: api.evaluateEmptyDirectories(config).violations,
            parsed: (() => {
              try {
                return api.evaluateOneDeclarationPerFile(config, {});
              } catch (error) {
                return error instanceof Error ? error.message.split(':')[0] : String(error);
              }
            })(),
            engine: (() => {
              try {
                return api.typescriptEngine();
              } catch (error) {
                return error instanceof Error ? error.message.split(':')[0] : String(error);
              }
            })(),
          };
        } finally {
          jest.dontMock('typescript');
          jest.dontMock('@typescript/typescript6');
        }
      });
      expect(verdict).toEqual({
        empty: ['src/empty — empty directory: no files in the subtree'],
        parsed: '@hoshinotatsuya/arch-gates',
        engine: '@hoshinotatsuya/arch-gates',
      });
    } finally {
      project.cleanup();
    }
  });
});

describe('own types of the public API convert back to compiler nodes only for its own nodes', () => {
  it('a ParsedSource not from parsing is refused, not an empty walk', () => {
    expect(() => asTsSourceFile({ fileName: 'x.ts', text: 'export const a = 1;' })).toThrow(
      'x.ts: not a file parsed by the package compiler (parseSourceFile)',
    );
    // A node with a body (`statements`) but not a file; the "file" kind without a body is not a parsed file either.
    const ts = realRequire('typescript') as typeof import('typescript');
    const block = Object.assign(ts.factory.createBlock([]), { fileName: 'b.ts', text: '' });
    const hollow = { kind: ts.SyntaxKind.SourceFile, fileName: 'h.ts', text: '' };
    expect(() => asTsSourceFile(block)).toThrow('b.ts: not a file');
    expect(() => asTsSourceFile(hollow)).toThrow('h.ts: not a file');
    const parsed = ts.createSourceFile('ok.ts', 'export const a = 1;', ts.ScriptTarget.Latest, true);
    expect(asTsSourceFile(parsed)).toBe(parsed);
  });

  it('a TypeProgram without type checking is refused', () => {
    expect(() => asTsProgram({ getSourceFiles: () => [] })).toThrow(
      'not a program of the package compiler (createProgram): no type checking',
    );
    // Half a program (type checking without the lib marker and vice versa) is refused too.
    const half = { getSourceFiles: () => [], getTypeChecker: () => ({}) };
    const otherHalf = { getSourceFiles: () => [], isSourceFileDefaultLibrary: () => false };
    expect(() => asTsProgram(half)).toThrow('no type checking');
    expect(() => asTsProgram(otherHalf)).toThrow('no type checking');
  });
});
