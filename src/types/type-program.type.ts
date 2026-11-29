import type { ParsedSource } from './parsed-source.type';

/**
 * A type-checked TypeScript program (`createProgram`) — a type of its own instead of
 * `ts.Program` for the same reason as `ParsedSource`: in TypeScript 7 it is absent from the
 * main entry `typescript`.
 */
export interface TypeProgram {
  getSourceFiles(): readonly ParsedSource[];
}
