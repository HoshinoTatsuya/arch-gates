import type TS from 'typescript';

import type { TypeProgram } from '../types/type-program.type';

/**
 * `TypeProgram` from the public API, converted back to a program of the package's compiler.
 * An object without type checking (a hand-made `{getSourceFiles}`) is refused, not
 * zero type-based findings.
 */
export function asTsProgram(program: TypeProgram): TS.Program {
  const candidate = program as TS.Program;
  if (
    typeof candidate.getTypeChecker !== 'function' ||
    typeof candidate.isSourceFileDefaultLibrary !== 'function'
  ) {
    throw new Error('not a program of the package compiler (createProgram): no type checking');
  }
  return candidate;
}
