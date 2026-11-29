import { readdirSync } from 'node:fs';
import { join } from 'node:path';

import { JEST_INVOCATION } from './jest-invocation.constant';

/**
 * Absolute paths of files that look like tests (JEST_INVOCATION.testFile) under
 * the root — without `node_modules`, `.git`, `dist`, `coverage` and `skipDirs` (from
 * the root, with `/`). They are needed to check the VALUE of a selection pattern: a pattern
 * that every test of the project matches (`jest spec`, `jest '\.ts$'`) does not
 * narrow the run, even though it looks like a path.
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
