import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Files changed relative to `base` (`origin/main`): the branch commits
 * (`base...HEAD`), edits of the working tree and the index, new non-ignored
 * files. Only those existing on disk: git lists a deleted file, but
 * there is nothing to judge in it. The hook's "changed only" mode; no `base` ref is a
 * refusal, not an empty list (an empty one would mean "nothing to judge").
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
