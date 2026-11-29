import type TS from 'typescript';

import { loadedTypescript } from './loaded-typescript';

/**
 * The compiler JS API for the package modules, instead of `import ts from 'typescript'`:
 * a static import would take the main entry of the project's `typescript`, and in TypeScript
 * 7 it has no API (`ts.ScriptTarget` is undefined). A member access loads the
 * compiler (`loadedTypescript`) on the first parse, not on the package import.
 */
export const ts: typeof TS = new Proxy({} as typeof TS, {
  get: (_target, key) => Reflect.get(loadedTypescript().api, key),
});
