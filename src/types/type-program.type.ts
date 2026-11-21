import type { ParsedSource } from './parsed-source.type';

/**
 * Программа TypeScript с проверкой типов (`createProgram`) — свой тип вместо
 * `ts.Program` по той же причине, что `ParsedSource`: в TypeScript 7 его в
 * главном входе `typescript` нет.
 */
export interface TypeProgram {
  getSourceFiles(): readonly ParsedSource[];
}
