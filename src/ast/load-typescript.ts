import type TS from 'typescript';

import { failureText } from '../errors/failure-text';
import type { TypescriptEngine } from '../types/typescript-engine.type';

/**
 * The TypeScript compiler JS API for parsing sources, in order:
 *  1. the project's `typescript` (peer), if it has `createSourceFile` and
 *     `createProgram` (TypeScript 5.9 and 6.x): parsing with the same compiler that
 *     builds the project;
 *  2. `@typescript/typescript6`: the 6.x API for a project on TypeScript 7+: the main
 *     entry of `typescript` 7 contains only `{version, versionMajorMinor}`, the JS API
 *     moved to `typescript/unstable/*` (unstable, a different parse tree);
 *  3. otherwise a refusal saying what to install. Not "skip parsing": a gate that
 *     could not parse would answer "no violations" about what it did not see.
 *
 * `load` is a module loader by name (the package's require: the peer `typescript`
 * resolves the same way the package resolves it).
 */
export function loadTypescript(
  load: (id: string) => unknown,
): TypescriptEngine & { readonly api: typeof TS } {
  const tried: string[] = [];
  for (const id of ['typescript', '@typescript/typescript6'] as const) {
    let candidate: unknown;
    try {
      candidate = load(id);
    } catch (error) {
      tried.push(`${id} does not load (${failureText(error).split('\n')[0]})`);
      continue;
    }
    const api = (typeof candidate === 'object' && candidate !== null ? candidate : {}) as Partial<typeof TS>;
    if (typeof api.createSourceFile === 'function' && typeof api.createProgram === 'function') {
      return { module: id, version: String(api.version), api: api as typeof TS };
    }
    tried.push(`${id}${typeof api.version === 'string' ? ` ${api.version}` : ''} has no compiler JS API`);
  }
  throw new Error(
    `@hoshinotatsuya/arch-gates: no TypeScript compiler with the JS API (createSourceFile, createProgram) to parse sources: ${tried.join('; ')}. ` +
      'For TypeScript 7+ the API comes from the package @typescript/typescript6, a dependency of arch-gates: reinstall the project dependencies.',
  );
}
