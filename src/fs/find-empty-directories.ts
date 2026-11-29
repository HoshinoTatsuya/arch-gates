import { type Dirent, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import { normalizeDir } from '../files/normalize-dir';

/**
 * Directories under `root` whose subtree has NO FILE AT ALL, and directories
 * that could not be read. Paths are relative to `root`, with `/`.
 *
 * Why "no files in the subtree" and not "no entries" (`find -type d -empty`):
 * a directory containing only other empty directories is empty in essence, and exactly
 * such a leftover was the most expensive one: `analysis/controllers/{dtos,presenters,
 * schemas}` was an EMPTY copy of the layout of the live `analysis/presentation/`.
 * `find -type d -empty` would name three leaves and say nothing about `controllers`,
 * so after removing the leaves the leftover would remain, and with it the ambiguity
 * "which of the two layouts is the real one".
 *
 * The TOPMOST empty directory is named, not every level: that is exactly the
 * path to remove, and one removal closes the whole subtree.
 * Inner levels in the message would not be separate findings but copies
 * of one.
 *
 * "Could not read" is a VIOLATION, not a skip: an unread directory is not
 * equal to a checked one. At the same time, for the PARENT such a subtree counts as
 * non-empty: otherwise one read failure would produce a second, false finding
 * ("the parent is empty"), and the real cause would drown.
 *
 * `node_modules` at any depth is excluded from the walk: its contents are
 * created by the package manager, they are not in the repository and there is nothing to fix. By
 * default everything else under src is judged, including the vendored `src/package`: git
 * cannot store an empty directory at all, so any such directory in the work
 * tree is local sediment, not someone's delivery. `skipDirs` (0.5.0)
 * excludes directories by PATH, for a layout where a directory lives by its own
 * rules (a generated client, a submodule).
 *
 * Symbolic links to directories are NOT resolved (`isDirectory()` of a Dirent
 * is false for them): they count as content of the parent. Otherwise the walk could go
 * into a cycle, and a link to an empty directory outside the tree would become a finding not about us.
 */
/** Files that do not count as directory content. */
const NOT_CONTENT: ReadonlySet<string> = new Set(['.DS_Store', '.gitkeep', '.keep', 'Thumbs.db']);

export function findEmptyDirectories(
  root: string,
  options: {
    /**
     * Directories (relative to `root`, with `/`) that are not judged: they are not
     * walked and, like `node_modules`, fill the parent. Empty by default.
     */
    readonly skipDirs?: readonly string[];
  } = {},
): {
  violations: { path: string; reason: string }[];
  visited: number;
} {
  const skipped = new Set((options.skipDirs ?? []).map(normalizeDir));
  const violations: { path: string; reason: string }[] = [];
  let visited = 0;

  const pathFromRoot = (dir: string): string => relative(root, dir).split(sep).join('/');

  /**
   * Returns whether the subtree has at least one file, and the findings of the subtree.
   * The PARENT takes them, and only if this directory itself is non-empty: otherwise
   * the parent names it as a whole and drops the inner levels.
   */
  const walk = (dir: string): { hasFiles: boolean; nested: typeof violations } => {
    visited += 1;

    let entries: Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch (error) {
      violations.push({
        path: pathFromRoot(dir),
        reason: `directory is not readable: ${error instanceof Error ? error.message : String(error)}`,
      });
      return { hasFiles: true, nested: [] };
    }

    let hasFiles = false;
    const nested: typeof violations = [];

    for (const entry of entries) {
      if (!entry.isDirectory()) {
        // OS junk and "keep the directory" markers do not count as content: a directory
        // with a single `.DS_Store` (macOS Finder) or `.gitkeep` is the same empty
        // leftover, and previously it hid from the gate (external audit of 13.11.2026).
        if (!NOT_CONTENT.has(entry.name)) {
          hasFiles = true;
        }
        continue;
      }

      if (entry.name === 'node_modules' || skipped.has(pathFromRoot(join(dir, entry.name)))) {
        // A skipped subtree is not judged, but it fills the parent:
        // a directory with node_modules (or an excluded directory) inside cannot be called
        // empty, otherwise the exclusion would produce a false finding for the parent.
        hasFiles = true;
        continue;
      }

      const child = walk(join(dir, entry.name));
      if (child.hasFiles) {
        hasFiles = true;
        nested.push(...child.nested);
      } else {
        // Findings from INSIDE an empty directory are deliberately not carried over here:
        // it absorbs them itself, and one top path goes into the report.
        nested.push({
          path: pathFromRoot(join(dir, entry.name)),
          reason: 'empty directory: no files in the subtree',
        });
      }
    }

    return { hasFiles, nested };
  };

  const top = walk(root);
  violations.push(...top.nested);

  // The walk root itself may turn out empty too, and there is no one to name it:
  // it does not take part in the loop above.
  if (!top.hasFiles) {
    violations.push({
      path: '.',
      reason: 'empty directory: no files in the subtree',
    });
  }

  return { violations, visited };
}
