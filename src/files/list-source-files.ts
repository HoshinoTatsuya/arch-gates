import type { ArchConfig } from '../types/arch-config.type';
import { listFilesUnderSourceRoots } from './list-files-under-source-roots';

/** A TypeScript source: `.ts`, `.tsx`, `.mts`, `.cts`. */
const SOURCE = /\.(?:ts|tsx|mts|cts)$/;

/**
 * A declaration file: `.d.ts`, `.d.mts`, `.d.cts` and `.d.<ext>.ts`
 * (allowArbitraryExtensions, `styles.d.css.ts`): it contains no code.
 */
const DECLARATION = /\.d\.(?:[mc]?ts|[^/.]+\.ts)$/;

/**
 * Paths (relative to the root, with `/`) of all TypeScript sources (`.ts`,
 * `.tsx`, `.mts`, `.cts`) under the source directories, except declaration files
 * (`.d.ts`, `.d.mts`, `.d.cts`, `.d.<ext>.ts`), `node_modules` at any
 * depth and the `excludeDirs` directories. Sorted: the order of findings does not depend
 * on the file system.
 *
 * Before 0.5.0 only `.ts` was taken: a `.tsx` component and an `.mts` module dropped out of
 * the sample of ALL gates silently: "no violations" about files nobody looked at.
 *
 * A missing source directory is a refusal, not an empty sample: a typo in the
 * config would otherwise switch off all gates at once, and "zero violations" on an empty
 * sample is indistinguishable from a healthy tree.
 */
export function listSourceFiles(config: ArchConfig): string[] {
  return listFilesUnderSourceRoots(config, (file) => SOURCE.test(file) && !DECLARATION.test(file));
}
