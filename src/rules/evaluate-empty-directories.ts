import { join } from 'node:path';

import { normalizeDir } from '../files/normalize-dir';
import { findEmptyDirectories } from '../fs/find-empty-directories';
import type { ArchConfig } from '../types/arch-config.type';

/**
 * Пустых каталогов под каталогами исходников нет. git пустой каталог не
 * хранит — его не видно ни в диффе, ни в ревью; худший такой рудимент —
 * ПУСТАЯ копия раскладки живого модуля рядом с настоящей. Списка исключений
 * нет намеренно: если каталог обязан быть пустым, это не исходники.
 *
 * `respectExcludeDirs` (0.5.0, по умолчанию выключено): каталоги
 * `ArchConfig.excludeDirs` не обходятся и здесь — та же раскладка, что у
 * выборки файлов, без второго `ArchConfig` под это правило. По умолчанию
 * прежний ответ: vendored-каталог судится и тут (пустой каталог в нём — тоже
 * локальный осадок), и включение исключения — решение проекта, а не тихая
 * смена вердикта при обновлении библиотеки.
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
