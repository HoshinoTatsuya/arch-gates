import { utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  checkHandBuiltErrorControl,
  HAND_BUILT_ERROR_CONTROL_SITES,
} from '../rules/check-hand-built-error-control';
import { fixtureProject } from '../testing/fixture-project';
import { asTsProgram } from './as-ts-program';
import { createProgram as createTypeProgram } from './create-program';

/** Программа компилятора пакета: спека читает её методы, которых нет в публичном `TypeProgram`. */
const createProgram = (...args: Parameters<typeof createTypeProgram>) =>
  asTsProgram(createTypeProgram(...args));

const TSCONFIG = JSON.stringify({
  compilerOptions: { strict: true, target: 'es2022', module: 'commonjs', lib: ['es2022'], outDir: 'dist' },
  include: ['src'],
});

describe('createProgram', () => {
  /**
   * Windows: путь от корня, собранный `join`'ом, идёт с `\`, а компилятор
   * называет файлы через `/`. Ключ в форме ОС не находился — контрольный
   * пример «не попадал в программу», а соседний виртуальный файл не резолвился.
   */
  it('виртуальные файлы с путями в форме Windows: найдены, соседний импорт резолвится', () => {
    // Контрольный пример строит URL — нужна lib dom, как у проектов с ним.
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

  describe('кэш процесса по корню и tsconfig', () => {
    const project = fixtureProject({
      'tsconfig.build.json': TSCONFIG,
      'src/a.ts': 'export const a = 1;\n',
    });
    afterAll(() => project.cleanup());
    const config = { root: project.root };
    const file = (path: string, text: string, secondsAgo = 0): void => {
      writeFileSync(join(project.root, path), text);
      // Отметка времени сдвигается явно: два изменения подряд в одну
      // миллисекунду неотличимы по mtime, а размер мог совпасть.
      const at = new Date(Date.UTC(2026, 0, 1) + secondsAgo * 1000);
      utimesSync(join(project.root, path), at, at);
    };

    it('та же программа, пока ничего не менялось', () => {
      expect(createProgram(config)).toBe(createProgram(config));
    });

    it('изменённый файл — новая программа с новым текстом', () => {
      const before = createProgram(config);
      file('src/a.ts', 'export const a = 22;\n', 7);
      const after = createProgram(config);
      expect(after).not.toBe(before);
      expect(after.getSourceFile(`${project.root}/src/a.ts`)?.text).toBe('export const a = 22;\n');
    });

    it('новый корневой файл — новая программа', () => {
      const before = createProgram(config);
      file('src/b.ts', 'export const b = 1;\n', 9);
      const after = createProgram(config);
      expect(after).not.toBe(before);
      expect(after.getSourceFile(`${project.root}/src/b.ts`)).toBeDefined();
    });

    it('другой tsconfig того же корня — своя программа', () => {
      file('tsconfig.other.json', TSCONFIG.replace('es2022"]', 'es2022", "dom"]'), 11);
      expect(createProgram(config, 'tsconfig.other.json')).not.toBe(createProgram(config));
    });

    it('программа с виртуальным файлом берёт разобранные lib у программы дерева', () => {
      const tree = createProgram(config);
      const virtual = createProgram(config, 'tsconfig.build.json', new Map([['src/v.ts', 'export {};\n']]));
      const lib = tree.getSourceFiles().find((sourceFile) => tree.isSourceFileDefaultLibrary(sourceFile));
      expect(lib).toBeDefined();
      expect(virtual.getSourceFile(lib?.fileName ?? '')).toBe(lib);
      expect(virtual).not.toBe(tree);
    });

    /** Аудит 15.11.2026: 4 программы по ~0.9 ГБ в одном воркере; потолок — одна. */
    it('кэш держит одну программу: программа другого корня вытесняет прежнюю', () => {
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
