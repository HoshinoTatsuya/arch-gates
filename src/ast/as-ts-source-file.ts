import type TS from 'typescript';

import type { ParsedSource } from '../types/parsed-source.type';
import { ts } from './typescript-api';

/**
 * `ParsedSource` из публичного API — обратно в узел компилятора пакета. Объект,
 * который не файл разбора этого компилятора (свой `{fileName, text}`, узел
 * другого вида), — отказ: обход по чужому дереву ответил бы «нарушений нет».
 */
export function asTsSourceFile(source: ParsedSource): TS.SourceFile {
  const node = source as TS.SourceFile;
  if (node.kind !== ts.SyntaxKind.SourceFile || !Array.isArray(node.statements)) {
    throw new Error(`${source.fileName}: не файл, разобранный компилятором пакета (parseSourceFile)`);
  }
  return node;
}
