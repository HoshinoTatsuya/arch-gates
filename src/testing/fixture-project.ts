import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/**
 * Проект-фикстура во временном каталоге: файлы задаются картой `путь → текст`,
 * пустой каталог — значением `null`. Удаляется только каталог, созданный здесь
 * же через mkdtemp: путь удаления не приходит извне.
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
        throw new Error(`отказ удалять ${root}: это не каталог фикстуры`);
      }
      rmSync(root, { recursive: true, force: true });
    },
  };
};
