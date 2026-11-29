import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

import { listSourceFiles } from './files/list-source-files';
import { isProductionFile } from './rules/is-production-file';

const ROOT = join(__dirname, '..');

/** A value from `typescript` (not `import type`): static import, require, dynamic import. */
const VALUE_IMPORT =
  /^\s*import\s+(?!type\s)[^;]*?from\s+['"]typescript['"]|\brequire\(\s*['"]typescript['"]\s*\)|\bimport\(\s*['"]typescript['"]\s*\)/m;

/** A declaration reference to `typescript`: import, re-export, `import("typescript")`. */
const TYPESCRIPT_IN_DECLARATION = /from\s+['"]typescript['"]|import\(\s*['"]typescript['"]\s*\)/;

/** Relative references of a declaration to neighbouring declarations. */
const RELATIVE_REFERENCE = /(?:from\s+|import\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g;

/**
 * The boundary with the TypeScript compiler. Production code takes the API only through
 * `ast/typescript-api` (the project's compiler or `@typescript/typescript6`):
 * a static value import from `typescript` in a project on TypeScript 7 yields
 * an entry without the API. Declarations reachable from the package entries do not
 * reference `typescript`: in TypeScript 7 its main entry does not contain compiler types
 * (TS2694 for a consumer with `skipLibCheck: false`).
 */
describe('boundary with the TypeScript compiler', () => {
  it('production code does not import values from typescript, only types; the API goes through ast/typescript-api', () => {
    const production = listSourceFiles({ root: ROOT }).filter(isProductionFile);
    const texts = production.map((file) => [file, readFileSync(join(ROOT, file), 'utf8')] as const);
    expect(texts.filter(([, text]) => VALUE_IMPORT.test(text)).map(([file]) => file)).toEqual([]);
    // The sample did not degenerate: it contains files that parse TypeScript.
    expect(
      texts.filter(
        ([, text]) => text.includes("from './typescript-api'") || text.includes("ast/typescript-api'"),
      ).length,
    ).toBeGreaterThanOrEqual(14);
  });

  it('the pattern catches value import forms and does not catch import type', () => {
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

  it('declarations reachable from the package entries do not reference typescript', () => {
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
    // The sample did not degenerate: the walk reached declarations that parse (parseSourceFile, createProgram).
    expect(reached.size).toBeGreaterThan(100);
    expect([...reached].some((path) => path.endsWith('ast/create-program.d.ts'))).toBe(true);
  });
});
