import { join } from 'node:path';

import { normalizeDir } from '../files/normalize-dir';
import { findEmptyDirectories } from '../fs/find-empty-directories';
import type { ArchConfig } from '../types/arch-config.type';

/**
 * There are no empty directories under the source directories. git does not store an empty
 * directory — it is visible neither in a diff nor in a review; the worst such leftover is
 * an EMPTY copy of the layout of a live module next to the real one. There is
 * deliberately no exclusion list: if a directory must be empty, it is not sources.
 *
 * `respectExcludeDirs` (0.5.0, off by default): the directories of
 * `ArchConfig.excludeDirs` are not walked here either — the same layout as for
 * the file sample, without a second `ArchConfig` for this rule. By default
 * the previous answer: a vendored directory is judged here too (an empty directory in it is also
 * local sediment), and enabling the exclusion is the project's decision, not a silent
 * change of verdict on a library update.
 */
export function evaluateEmptyDirectories(
  config: ArchConfig,
  options: { readonly respectExcludeDirs?: boolean } = {},
): {
  readonly visited: number;
  readonly violations: readonly string[];
} {
  let visited = 0;
  const violations: string[] = [];
  const excluded = options.respectExcludeDirs === true ? (config.excludeDirs ?? []) : [];
  for (const sourceRoot of config.sourceRoots ?? ['src']) {
    const prefix = `${normalizeDir(sourceRoot)}/`;
    const skipDirs = excluded
      .map(normalizeDir)
      .filter((dir) => dir.startsWith(prefix))
      .map((dir) => dir.slice(prefix.length));
    const result = findEmptyDirectories(join(config.root, sourceRoot), { skipDirs });
    visited += result.visited;
    violations.push(
      ...result.violations.map(
        ({ path, reason }) => `${path === '.' ? sourceRoot : `${sourceRoot}/${path}`} — ${reason}`,
      ),
    );
  }
  return { visited, violations };
}
