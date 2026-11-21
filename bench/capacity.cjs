'use strict';
/**
 * Замер цены гейтов. Запуск: `pnpm build && node bench/capacity.cjs [корень проекта …]`.
 *
 * Без аргументов — синтетический проект на 1 / 5 / 20 тыс. файлов (каталог
 * из mkdtemp, удаляется после замера). С аргументами — настоящие проекты
 * (только чтение): у каждого `src/` и `tsconfig.json` в корне.
 *
 * Меряются гейты, читающие каждый файл: разбор AST (`oneDeclarationPerFile`,
 * `specsDoNotTimeWithWallClock`), список файлов tsc (`typeCheckNotSuppressed`)
 * и программа с проверкой типов (`handBuiltErrorsOffWire`) — она одна строит
 * типы и обычно решает, уложится ли прогон.
 */
const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, sep } = require('node:path');
const { performance } = require('node:perf_hooks');
const {
  evaluateHandBuiltErrors,
  evaluateOneDeclarationPerFile,
  evaluateTypeCheckSuppressions,
  evaluateWallClockInSpecs,
  listSourceFiles,
} = require('../dist/index.js');

const mb = () => Math.round(process.memoryUsage().rss / 1024 / 1024);

function time(label, body) {
  const started = performance.now();
  const result = body();
  console.log(`  ${label}: ${((performance.now() - started) / 1000).toFixed(2)} с, RSS ${mb()} МБ`);
  return result;
}

function measure(root) {
  const config = { root };
  const files = listSourceFiles(config).length;
  console.log(`${root}: файлов исходников ${files}`);
  time('oneDeclarationPerFile', () => evaluateOneDeclarationPerFile(config, {}));
  time('specsDoNotTimeWithWallClock', () => evaluateWallClockInSpecs(config, {}));
  time('typeCheckNotSuppressed', () => evaluateTypeCheckSuppressions(config, ['tsconfig.json']));
  time('handBuiltErrorsOffWire', () => evaluateHandBuiltErrors(config, {}, { tsconfig: 'tsconfig.json' }));
}

function synthetic(count) {
  const root = mkdtempSync(join(tmpdir(), 'arch-gates-bench-'));
  writeFileSync(
    join(root, 'tsconfig.json'),
    JSON.stringify({ compilerOptions: { strict: true, target: 'es2022', module: 'commonjs' }, include: ['src'] }),
  );
  for (let i = 0; i < count; i++) {
    const dir = join(root, 'src', `m${i % 200}`);
    mkdirSync(dir, { recursive: true });
    // Импорт неглубокий (каждый файл — от одного из первых 50): цепочка в тысячи
    // звеньев переполняет стек самого компилятора и не похожа на проект.
    const base = i % 50;
    const next = i >= 50 ? `import { S${base} } from '../m${base % 200}/s${base}';\nexport const uses${i} = S${base};\n` : '';
    writeFileSync(
      join(dir, `s${i}.ts`),
      `${next}export class S${i} {\n  public run(value: number): number {\n    if (value < 0) {\n      throw new Error('отрицательное');\n    }\n    return value * ${i};\n  }\n}\n`,
    );
    if (i % 4 === 0) {
      writeFileSync(
        join(dir, `s${i}.spec.ts`),
        `import { S${i} } from './s${i}';\nit('считает', () => {\n  expect(new S${i}().run(2)).toBe(${2 * i});\n});\n`,
      );
    }
  }
  return root;
}

function main() {
  const roots = process.argv.slice(2);
  if (roots.length > 0) {
    for (const root of roots) {
      measure(root);
    }
    return;
  }
  for (const count of [1_000, 5_000, 20_000]) {
    const root = synthetic(count);
    try {
      measure(root);
    } finally {
      // Удаляется только каталог, созданный mkdtemp этим прогоном.
      if (root.startsWith(tmpdir() + sep) && root.includes('arch-gates-bench-')) {
        rmSync(root, { recursive: true, force: true });
      }
    }
  }
}

main();
