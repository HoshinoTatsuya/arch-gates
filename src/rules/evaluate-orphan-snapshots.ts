import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { normalizeDir } from '../files/normalize-dir';
import { toPosixRelative } from '../files/to-posix-relative';
import type { ArchConfig } from '../types/arch-config.type';

/**
 * Orphaned jest snapshots: `__snapshots__/<spec>.snap` with no spec `<spec>` next to its
 * directory. After a spec is moved, the snapshot stays at the old
 * place, and `jest --ci` fails on "obsolete snapshot file" with ALL tests
 * green (with `--ci` jest does not delete an obsolete file). The walk covers the source
 * directories without `node_modules` and `excludeDirs`. `snapshots` is how many snapshots
 * were found (the sample did not degenerate).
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
              `${toPosixRelative(config.root, join(path, snapshot))}: no spec ${toPosixRelative(config.root, spec)} — the snapshot is orphaned (move it together with the spec or delete it)`,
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
      throw new Error(`source directory ${sourceRoot} not found under ${config.root}`);
    }
    walk(dir);
  }
  return { snapshots, violations: violations.sort() };
}
