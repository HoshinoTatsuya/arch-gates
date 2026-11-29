/**
 * A parsed tsconfig (`parseTsconfig`): the sample files and the compiler options —
 * a type of its own instead of `ts.ParsedCommandLine` (in TypeScript 7 it is absent from the main entry
 * `typescript`).
 */
export interface ParsedTsconfig {
  readonly fileNames: readonly string[];
  readonly options: Readonly<Record<string, unknown>>;
}
