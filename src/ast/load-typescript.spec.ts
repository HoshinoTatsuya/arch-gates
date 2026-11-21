import type * as Index from '../index';
import { fixtureProject } from '../testing/fixture-project';
import { asTsProgram } from './as-ts-program';
import { asTsSourceFile } from './as-ts-source-file';
import { loadTypescript } from './load-typescript';

const realRequire = (id: string): unknown => require(id);

/** Главный вход `typescript` 7.x (lib/version.cjs 7.0.2): JS API компилятора в нём нет. */
const TYPESCRIPT_7_ENTRY = Object.freeze({ version: '7.0.2', versionMajorMinor: '7.0' });

const notFound = (id: string): never => {
  throw Object.assign(new Error(`Cannot find module '${id}'\nRequire stack: …`), {
    code: 'MODULE_NOT_FOUND',
  });
};

/** Загрузчик: `typescript` — как задано, остальное — настоящий require (или «не найден»). */
const loader =
  (typescript: unknown, typescript6: 'real' | 'absent') =>
  (id: string): unknown => {
    if (id === 'typescript') {
      return typescript === 'absent' ? notFound(id) : typescript;
    }
    return typescript6 === 'absent' ? notFound(id) : realRequire(id);
  };

describe('loadTypescript: компилятор с JS API — проекта, иначе @typescript/typescript6, иначе отказ', () => {
  it('TypeScript проекта с API (5.9) — он сам, а не запасной', () => {
    const engine = loadTypescript(loader(realRequire('typescript'), 'real'));
    expect([engine.module, engine.version, engine.api]).toEqual([
      'typescript',
      '5.9.3',
      realRequire('typescript'),
    ]);
  });

  it('TypeScript 7 (вход без API) — @typescript/typescript6 с API 6.x', () => {
    const engine = loadTypescript(loader(TYPESCRIPT_7_ENTRY, 'real'));
    expect([engine.module, engine.version, typeof engine.api.createSourceFile]).toEqual([
      '@typescript/typescript6',
      '6.0.3',
      'function',
    ]);
  });

  it('typescript не установлен — тоже @typescript/typescript6', () => {
    expect(loadTypescript(loader('absent', 'real')).module).toBe('@typescript/typescript6');
  });

  it('ни у кого нет API — отказ, называющий обе причины и что поставить', () => {
    expect(() => loadTypescript(loader(TYPESCRIPT_7_ENTRY, 'absent'))).toThrow(
      "нет компилятора TypeScript с JS API (createSourceFile, createProgram) для разбора исходников: typescript 7.0.2 — без JS API компилятора; @typescript/typescript6 не загружается (Cannot find module '@typescript/typescript6'). С TypeScript 7+ API даёт пакет @typescript/typescript6",
    );
    expect(() => loadTypescript(() => null)).toThrow(
      'typescript — без JS API компилятора; @typescript/typescript6 — без JS API компилятора.',
    );
  });

  it('половина API (createSourceFile без createProgram) — не компилятор', () => {
    const half = { version: '9.0.0', createSourceFile: () => undefined };
    expect(loadTypescript(loader(half, 'real')).module).toBe('@typescript/typescript6');
  });
});

describe('пакет без компилятора: импорт и правила без разбора TypeScript работают', () => {
  it('TypeScript 7 без @typescript/typescript6: пустые каталоги судятся, разбор — понятный отказ', () => {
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
        empty: ['src/empty — пустой каталог: в поддереве нет ни одного файла'],
        parsed: '@hoshinotatsuya/arch-gates',
        engine: '@hoshinotatsuya/arch-gates',
      });
    } finally {
      project.cleanup();
    }
  });
});

describe('свои типы публичного API — обратно в узлы компилятора только свои', () => {
  it('ParsedSource не из разбора — отказ, а не пустой обход', () => {
    expect(() => asTsSourceFile({ fileName: 'x.ts', text: 'export const a = 1;' })).toThrow(
      'x.ts: не файл, разобранный компилятором пакета (parseSourceFile)',
    );
    // Узел с телом (`statements`), но не файл; вид «файл» без тела — тоже не файл разбора.
    const ts = realRequire('typescript') as typeof import('typescript');
    const block = Object.assign(ts.factory.createBlock([]), { fileName: 'b.ts', text: '' });
    const hollow = { kind: ts.SyntaxKind.SourceFile, fileName: 'h.ts', text: '' };
    expect(() => asTsSourceFile(block)).toThrow('b.ts: не файл');
    expect(() => asTsSourceFile(hollow)).toThrow('h.ts: не файл');
    const parsed = ts.createSourceFile('ok.ts', 'export const a = 1;', ts.ScriptTarget.Latest, true);
    expect(asTsSourceFile(parsed)).toBe(parsed);
  });

  it('TypeProgram без проверки типов — отказ', () => {
    expect(() => asTsProgram({ getSourceFiles: () => [] })).toThrow(
      'не программа компилятора пакета (createProgram): нет проверки типов',
    );
    // Половина программы (проверка типов без lib-признака и наоборот) — тоже отказ.
    const half = { getSourceFiles: () => [], getTypeChecker: () => ({}) };
    const otherHalf = { getSourceFiles: () => [], isSourceFileDefaultLibrary: () => false };
    expect(() => asTsProgram(half)).toThrow('нет проверки типов');
    expect(() => asTsProgram(otherHalf)).toThrow('нет проверки типов');
  });
});
