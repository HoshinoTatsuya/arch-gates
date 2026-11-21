import { execFileSync } from 'node:child_process';

/**
 * Есть ли у корня репозитория рабочее дерево git.
 *
 * Внутри образа сборки его нет: `.dockerignore` собирает контекст запретом по
 * умолчанию и `.git` не пускает, а в образе может не быть и самого git. Гейты,
 * которые спрашивают git, вне рабочего дерева обязаны проверять ДРУГОЕ
 * утверждение (файл доехал), а не пропускать проверку: проверки на коммите
 * считают пропуск отказом (`scripts/assert-no-skipped-tests.cjs`).
 */
export function isInsideGitWorkTree(root: string): boolean {
  try {
    execFileSync('git', ['rev-parse', '--is-inside-work-tree'], {
      cwd: root,
      stdio: 'ignore',
    });

    return true;
  } catch {
    return false;
  }
}
