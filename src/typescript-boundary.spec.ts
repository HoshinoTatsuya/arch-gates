import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

import { listSourceFiles } from './files/list-source-files';
import { isProductionFile } from './rules/is-production-file';

const ROOT = join(__dirname, '..');

/** Значение из `typescript` (не `import type`): статический импорт, require, динамический import. */
const VALUE_IMPORT =
  /^\s*import\s+(?!type\s)[^;]*?from\s+['"]typescript['"]|\brequire\(\s*['"]typescript['"]\s*\)|\bimport\(\s*['"]typescript['"]\s*\)/m;

/** Ссылка декларации на `typescript`: импорт, реэкспорт, `import("typescript")`. */
const TYPESCRIPT_IN_DECLARATION = /from\s+['"]typescript['"]|import\(\s*['"]typescript['"]\s*\)/;

/** Относительные ссылки декларации на соседние декларации. */
const RELATIVE_REFERENCE = /(?:from\s+|import\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g;

/**
 * Граница с компилятором TypeScript. Рабочий код берёт API только через
 * `ast/typescript-api` (компилятор проекта или `@typescript/typescript6`):
 * статический импорт значения из `typescript` у проекта на TypeScript 7 даёт
 * вход без API. Декларации, достижимые из входов пакета, на `typescript` не
 * ссылаются: в TypeScript 7 его главный вход типов компилятора не содержит
 * (TS2694 у потребителя со `skipLibCheck: false`).
 */
describe('граница с компилятором TypeScript', () => {
  it('рабочий код не импортирует значения из typescript — только тип; API — через ast/typescript-api', () => {
    const production = listSourceFiles({ root: ROOT }).filter(isProductionFile);
    const texts = production.map((file) => [file, readFileSync(join(ROOT, file), 'utf8')] as const);
    expect(texts.filter(([, text]) => VALUE_IMPORT.test(text)).map(([file]) => file)).toEqual([]);
    // Выборка не выродилась: файлы с разбором TypeScript в ней есть.
    expect(
      texts.filter(
        ([, text]) => text.includes("from './typescript-api'") || text.includes("ast/typescript-api'"),
      ).length,
    ).toBeGreaterThanOrEqual(14);
  });

  it('образец ловит формы импорта значения и не ловит import type', () => {
    expect(
      [
        "import ts from 'typescript';",
        "import * as ts from 'typescript';",
        "import { createSourceFile } from 'typescript';",
        "const ts = require('typescript');",
        "const ts = await import('typescript');",
        "import type TS from 'typescript';",
        "import type { SourceFile } from 'typescript';",
      ].map((line) => VALUE_IMPORT.test(line)),
    ).toEqual([true, true, true, true, true, false, false]);
  });

  it('декларации, достижимые из входов пакета, не ссылаются на typescript', () => {
    const entries = ['dist/index.d.ts', 'dist/internals.d.ts', 'dist/rules/rules.d.ts'].map((path) =>
      join(ROOT, path),
    );
    expect(entries.filter((path) => !existsSync(path)).map((path) => relative(ROOT, path))).toEqual([]);
    const reached = new Set<string>();
    const queue = [...entries];
    for (let path = queue.shift(); path !== undefined; path = queue.shift()) {
      if (reached.has(path)) {
        continue;
      }
      reached.add(path);
      for (const [, reference] of readFileSync(path, 'utf8').matchAll(RELATIVE_REFERENCE)) {
        const target = join(dirname(path), `${(reference ?? '').replace(/\.js$/, '')}.d.ts`);
        queue.push(existsSync(target) ? target : join(dirname(path), reference ?? '', 'index.d.ts'));
      }
    }
    const missing = [...reached].filter((path) => !existsSync(path));
    const leaking = [...reached].filter(
      (path) => existsSync(path) && TYPESCRIPT_IN_DECLARATION.test(readFileSync(path, 'utf8')),
    );
    expect([missing, leaking].map((paths) => paths.map((path) => relative(ROOT, path)))).toEqual([[], []]);
    // Выборка не выродилась: обход дошёл до деклараций с разбором (parseSourceFile, createProgram).
    expect(reached.size).toBeGreaterThan(100);
    expect([...reached].some((path) => path.endsWith('ast/create-program.d.ts'))).toBe(true);
  });
});
