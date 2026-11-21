import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import type { ArchConfig } from '../types/arch-config.type';
import { isInsideGitWorkTree } from './is-inside-git-work-tree';
import { listRepositoryFiles } from './list-repository-files';
import { normalizeDir } from './normalize-dir';
import { toPosixRelative } from './to-posix-relative';

/**
 * Пути (относительно корня, через `/`) файлов под каталогами исходников (по умолчанию `src`),
 * которые принимает `accept` (по пути от корня), кроме `node_modules` на любой
 * глубине и каталогов `excludeDirs`; выборка — обходом каталогов или из git
 * (`selection`). Отсортированы: порядок находок не зависит от файловой системы.
 *
 * Каталог исходников, которого нет, — отказ, а не пустая выборка: опечатка в
 * конфиге иначе выключила бы все гейты разом, а «нарушений ноль» на пустой
 * выборке неотличимо от исправного дерева.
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
      throw new Error(`каталог исходников ${sourceRoot} не найден под ${config.root}`);
    }
  }
  if (config.selection === 'git') {
    if (!isInsideGitWorkTree(config.root)) {
      throw new Error(`${config.root}: selection 'git', а рабочего дерева git нет`);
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
