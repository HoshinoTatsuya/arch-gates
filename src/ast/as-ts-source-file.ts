import type TS from 'typescript';

import type { ParsedSource } from '../types/parsed-source.type';
import { ts } from './typescript-api';

/**
 * `ParsedSource` from the public API, converted back to a node of the package's compiler. An object
 * that is not a parsed file of this compiler (a hand-made `{fileName, text}`, a node
 * of another kind) is refused: a walk over a foreign tree would answer "no violations".
 */
export function asTsSourceFile(source: ParsedSource): TS.SourceFile {
  const node = source as TS.SourceFile;
  if (node.kind !== ts.SyntaxKind.SourceFile || !Array.isArray(node.statements)) {
    throw new Error(`${source.fileName}: not a file parsed by the package compiler (parseSourceFile)`);
  }
  return node;
}
