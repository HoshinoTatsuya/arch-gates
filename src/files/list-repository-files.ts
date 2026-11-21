import { execFileSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Файлы репозитория: в индексе git плюс не в индексе, но и не игнорируемые
 * (`git ls-files --cached --others --exclude-standard`) — то, что уедет или
 * может уехать в свежий клон. Пути — относительно корня, через `/`.
 *
 * Только то, что есть на диске: файл, удалённый и ещё не закоммиченный, git
 * по-прежнему перечисляет, а прочитать его нельзя — «не смог прочитать»
 * выглядел бы поломкой гейта, а не ответом.
 *
 * Работает только в рабочем дереве git (isInsideGitWorkTree). Внутри образа CI
 * git'а нет, и там вызывающий берёт перечисление контекста сборки.
 */
export function listRepositoryFiles(root: string): string[] {
  const listed = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  }).split('\0');

  return [...new Set(listed)]
    .filter((path) => path.length > 0)
    .filter((path) => {
      try {
        return statSync(join(root, path)).isFile();
      } catch {
        return false;
      }
    })
    .sort();
}
