'use strict';
/**
 * Measures the cost of the gates. Run: `pnpm build && node bench/capacity.cjs [project root …]`.
 *
 * Without arguments: a synthetic project of 1 / 5 / 20 thousand files (a directory
 * from mkdtemp, removed after the measurement). With arguments: real projects
 * (read-only), each with `src/` and `tsconfig.json` at the root.
 *
 * Measured are the gates that read every file: AST parsing (`oneDeclarationPerFile`,
 * `specsDoNotTimeWithWallClock`), the tsc file list (`typeCheckNotSuppressed`)
 * and the type-checked program (`handBuiltErrorsOffWire`): it alone builds
 * types and usually decides whether the run fits.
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
  console.log(`  ${label}: ${((performance.now() - started) / 1000).toFixed(2)} s, RSS ${mb()} MB`);
  return result;
}

function measure(root) {
  const config = { root };
  const files = listSourceFiles(config).length;
  console.log(`${root}: source files ${files}`);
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
    // Shallow imports (each file imports one of the first 50): a chain of thousands
    // of links overflows the compiler's own stack and does not look like a project.
    const base = i % 50;
    const next = i >= 50 ? `import { S${base} } from '../m${base % 200}/s${base}';\nexport const uses${i} = S${base};\n` : '';
    writeFileSync(
      join(dir, `s${i}.ts`),
      `${next}export class S${i} {\n  public run(value: number): number {\n    if (value < 0) {\n      throw new Error('negative');\n    }\n    return value * ${i};\n  }\n}\n`,
    );
    if (i % 4 === 0) {
      writeFileSync(
        join(dir, `s${i}.spec.ts`),
        `import { S${i} } from './s${i}';\nit('computes', () => {\n  expect(new S${i}().run(2)).toBe(${2 * i});\n});\n`,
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
      // Only the directory created by mkdtemp in this run is removed.
      if (root.startsWith(tmpdir() + sep) && root.includes('arch-gates-bench-')) {
        rmSync(root, { recursive: true, force: true });
      }
    }
  }
}

main();
