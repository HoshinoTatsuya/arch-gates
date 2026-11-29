import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/**
 * A fixture project in a temporary directory: files are given by a `path → text` map,
 * an empty directory by the value `null`. Only a directory created here
 * through mkdtemp is removed: the removal path does not come from outside.
 */
export const fixtureProject = (
  files: Readonly<Record<string, string | null>>,
): { root: string; cleanup(): void } => {
  const root = mkdtempSync(join(tmpdir(), 'arch-gates-fixture-'));
  for (const [path, text] of Object.entries(files)) {
    const full = join(root, path);
    if (text === null) {
      mkdirSync(full, { recursive: true });
      continue;
    }
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, text);
  }
  return {
    root,
    cleanup: () => {
      if (!root.includes('arch-gates-fixture-')) {
        throw new Error(`refusing to remove ${root}: it is not a fixture directory`);
      }
      rmSync(root, { recursive: true, force: true });
    },
  };
};
