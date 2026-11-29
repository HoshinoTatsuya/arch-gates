import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import type { ArchConfig } from '../types/arch-config.type';
import { isInsideGitWorkTree } from './is-inside-git-work-tree';
import { listRepositoryFiles } from './list-repository-files';
import { normalizeDir } from './normalize-dir';
import { toPosixRelative } from './to-posix-relative';

/**
 * Paths (relative to the root, with `/`) of files under the source directories (by default `src`)
 * that `accept` takes (by the path from the root), except `node_modules` at any
 * depth and the `excludeDirs` directories; the sample comes from a directory walk or from git
 * (`selection`). Sorted: the order of findings does not depend on the file system.
 *
 * A missing source directory is a refusal, not an empty sample: a typo in the
 * config would otherwise switch off all gates at once, and "zero violations" on an empty
 * sample is indistinguishable from a healthy tree.
 */
export function listFilesUnderSourceRoots(config: ArchConfig, accept: (file: string) => boolean): string[] {
  const excluded = new Set((config.excludeDirs ?? []).map(normalizeDir));
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules' && !excluded.has(toPosixRelative(config.root, path))) {
          walk(path);
        }
      } else if (entry.isFile() && accept(toPosixRelative(config.root, path))) {
        out.push(toPosixRelative(config.root, path));
      }
    }
  };
  const roots = config.sourceRoots ?? ['src'];
  for (const sourceRoot of roots) {
    if (!existsSync(join(config.root, sourceRoot))) {
      throw new Error(`source directory ${sourceRoot} not found under ${config.root}`);
    }
  }
  if (config.selection === 'git') {
    if (!isInsideGitWorkTree(config.root)) {
      throw new Error(`${config.root}: selection 'git', but there is no git work tree`);
    }
    const prefixes = roots.map((root) => {
      const dir = normalizeDir(root);
      return dir === '.' || dir === '' ? '' : `${dir}/`;
    });
    return listRepositoryFiles(config.root).filter(
      (file) =>
        prefixes.some((prefix) => file.startsWith(prefix)) &&
        !file.split('/').includes('node_modules') &&
        ![...excluded].some((dir) => file === dir || file.startsWith(`${dir}/`)) &&
        accept(file),
    );
  }
  for (const sourceRoot of roots) {
    walk(join(config.root, sourceRoot));
  }
  return out.sort();
}
