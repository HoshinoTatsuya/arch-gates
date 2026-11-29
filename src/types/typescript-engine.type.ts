/**
 * The compiler with which the package parses sources (`typescriptEngine()`):
 * `typescript` is the project's compiler if it has a JS API (5.9, 6.x);
 * `@typescript/typescript6` is the 6.x API for a project on TypeScript 7+, where
 * the main entry `typescript` does not contain the compiler JS API.
 */
export interface TypescriptEngine {
  readonly module: 'typescript' | '@typescript/typescript6';
  readonly version: string;
}
