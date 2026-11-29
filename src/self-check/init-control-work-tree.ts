import { execFileSync } from 'node:child_process';

/**
 * Turns a control fixture directory into its own git work tree, for the rules that take the
 * file list from git (`noForbiddenScripts`). The fixture files stay untracked: the listing
 * takes untracked, not ignored files too. The `GIT_*` variables of the caller are dropped:
 * inside a git hook `GIT_DIR` points to the repository being committed, and `git init` would
 * reinitialize it instead of the fixture.
 */
export function initControlWorkTree(root: string): void {
  execFileSync('git', ['init', '--quiet'], {
    cwd: root,
    stdio: 'ignore',
    env: Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))),
  });
}
