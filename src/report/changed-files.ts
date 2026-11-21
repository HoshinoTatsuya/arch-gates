import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Файлы, изменённые относительно `base` (`origin/main`): коммиты ветки
 * (`base...HEAD`), правки рабочего дерева и индекса, новые неигнорируемые
 * файлы. Только существующие на диске: удалённый файл git перечисляет, а
 * судить в нём нечего. Режим хука «только изменённое»; ссылки `base` нет —
 * отказ, а не пустой список (пустой означал бы «судить нечего»).
 */
export function changedFiles(root: string, base: string): string[] {
  const git = (...args: string[]): string[] =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
      .split('\0')
      .filter((path) => path.length > 0);
  git('rev-parse', '--verify', '-q', `${base}^{commit}`);
  return [
    ...new Set([
      ...git('diff', '-z', '--name-only', `${base}...HEAD`),
      ...git('diff', '-z', '--name-only', 'HEAD'),
      ...git('ls-files', '-z', '--others', '--exclude-standard'),
    ]),
  ]
    .filter((path) => existsSync(join(root, path)))
    .sort();
}
