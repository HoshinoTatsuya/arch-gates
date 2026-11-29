import { execFileSync } from 'node:child_process';

/**
 * Whether the repository root has a git work tree.
 *
 * Inside a build image there is none: `.dockerignore` builds the context with a deny by
 * default and does not let `.git` in, and the image may not have git itself. Gates
 * that ask git must, outside a work tree, check a DIFFERENT
 * statement (the file arrived) instead of skipping the check: the commit checks
 * treat a skip as a failure (`scripts/assert-no-skipped-tests.cjs`).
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
