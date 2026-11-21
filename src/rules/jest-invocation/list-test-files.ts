import { readdirSync } from 'node:fs';
import { join } from 'node:path';

import { JEST_INVOCATION } from './jest-invocation.constant';

/**
 * Абсолютные пути файлов, похожих на тесты (JEST_INVOCATION.testFile), под
 * корнем — без `node_modules`, `.git`, `dist`, `coverage` и `skipDirs` (от
 * корня, через `/`). Нужны, чтобы проверить ЗНАЧЕНИЕ шаблона выборки: шаблон,
 * которому отвечает каждый тест проекта (`jest spec`, `jest '\.ts$'`), не
 * сужает прогон, хоть и выглядит путём.
 */
export function listTestFiles(root: string, skipDirs: readonly string[]): string[] {
  const skipped = new Set(skipDirs);
  const out: string[] = [];
  const walk = (dir: string, relative: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = relative === '' ? entry.name : `${relative}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!['node_modules', '.git', 'dist', 'coverage'].includes(entry.name) && !skipped.has(path)) {
          walk(join(dir, entry.name), path);
        }
      } else if (entry.isFile() && JEST_INVOCATION.testFile.test(path)) {
        out.push(join(dir, entry.name));
      }
    }
  };
  walk(root, '');
  return out.sort();
}
