import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ArchConfig } from '../types/arch-config.type';
import type { ParsedSource } from '../types/parsed-source.type';
import { ts } from './typescript-api';

/** Parse a file with the TypeScript compiler; the path is relative to the project root. */
export function parseSourceFile(config: ArchConfig, relativePath: string): ParsedSource {
  const text = readFileSync(join(config.root, relativePath), 'utf8');
  return ts.createSourceFile(relativePath, text, ts.ScriptTarget.Latest, true);
}
