import { execFileSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Repository files: in the git index plus not in the index but not ignored either
 * (`git ls-files --cached --others --exclude-standard`): what goes or
 * may go into a fresh clone. Paths are relative to the root, with `/`.
 *
 * Only what exists on disk: a file deleted and not yet committed is still
 * listed by git, but it cannot be read: "could not read" would
 * look like a broken gate rather than an answer.
 *
 * Works only in a git work tree (isInsideGitWorkTree). Inside a CI image
 * there is no git, and there the caller takes the build context enumeration.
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
