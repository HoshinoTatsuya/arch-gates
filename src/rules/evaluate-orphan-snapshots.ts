import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { normalizeDir } from '../files/normalize-dir';
import { toPosixRelative } from '../files/to-posix-relative';
import type { ArchConfig } from '../types/arch-config.type';

/**
 * Осиротевшие снимки jest: `__snapshots__/<спека>.snap`, рядом с каталогом
 * которого спеки `<спека>` нет. После переноса спеки снимок остаётся на старом
 * месте, и `jest --ci` падает на «obsolete snapshot file» при ВСЕХ зелёных
 * тестах (с `--ci` jest устаревший файл не удаляет). Обход — каталоги
 * исходников без `node_modules` и `excludeDirs`. `snapshots` — сколько снимков
 * найдено (выборка не выродилась).
 */
export function evaluateOrphanSnapshots(config: ArchConfig): {
  readonly snapshots: number;
  readonly violations: readonly string[];
} {
  const excluded = new Set((config.excludeDirs ?? []).map(normalizeDir));
  let snapshots = 0;
  const violations: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (
        !entry.isDirectory() ||
        entry.name === 'node_modules' ||
        excluded.has(toPosixRelative(config.root, path))
      ) {
        continue;
      }
      if (entry.name === '__snapshots__') {
        for (const snapshot of readdirSync(path).filter((name) => name.endsWith('.snap'))) {
          snapshots += 1;
          const spec = join(dir, snapshot.slice(0, -'.snap'.length));
          if (!existsSync(spec)) {
            violations.push(
              `${toPosixRelative(config.root, join(path, snapshot))}: спеки ${toPosixRelative(config.root, spec)} нет — снимок осиротел (перенесите его вместе со спекой или удалите)`,
            );
          }
        }
        continue;
      }
      walk(path);
    }
  };
  for (const sourceRoot of config.sourceRoots ?? ['src']) {
    const dir = join(config.root, sourceRoot);
    if (!existsSync(dir)) {
      throw new Error(`каталог исходников ${sourceRoot} не найден под ${config.root}`);
    }
    walk(dir);
  }
  return { snapshots, violations: violations.sort() };
}
