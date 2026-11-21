import type TS from 'typescript';

import type { TypeProgram } from '../types/type-program.type';

/**
 * `TypeProgram` из публичного API — обратно в программу компилятора пакета.
 * Объект без проверки типов (свой `{getSourceFiles}`) — отказ, а не ноль
 * находок по типам.
 */
export function asTsProgram(program: TypeProgram): TS.Program {
  const candidate = program as TS.Program;
  if (
    typeof candidate.getTypeChecker !== 'function' ||
    typeof candidate.isSourceFileDefaultLibrary !== 'function'
  ) {
    throw new Error('не программа компилятора пакета (createProgram): нет проверки типов');
  }
  return candidate;
}
