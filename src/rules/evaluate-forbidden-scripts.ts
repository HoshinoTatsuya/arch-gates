import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { isInsideGitWorkTree } from '../files/is-inside-git-work-tree';
import { listRepositoryFiles } from '../files/list-repository-files';
import { normalizeDir } from '../files/normalize-dir';
import { forbiddenScriptPatterns } from '../text/forbidden-script-patterns';
import { FORBIDDEN_SCRIPTS_LIMITS } from '../text/forbidden-scripts-limits.constant';
import type { ArchConfig } from '../types/arch-config.type';
import type { ForbiddenScriptsOptions } from '../types/forbidden-scripts-options.type';
import type { ForbiddenScriptsReport } from '../types/forbidden-scripts-report.type';

/**
 * The repository is written in one human language, except the declared translations: no
 * character of the forbidden `scripts` in any text file of the repository
 * (`listRepositoryFiles`: tracked plus untracked and not ignored, existing on disk), outside
 * `ArchConfig.excludeDirs` and `allowFiles`.
 *
 * Fail closed everywhere: outside a git work tree the list of files cannot be taken, and the
 * rule answers with a violation instead of skipping; an allowance for a file that is not in the
 * list is a stale allowance; an empty or invalid `scripts` list throws. A binary file (a NUL
 * byte in the first 8 KiB) is skipped and counted in `binary`, so a sample of only binary files
 * is visible.
 *
 * One violation per offending line, at its first forbidden character: the column counts code
 * points from 1. The output is sorted.
 */
export function evaluateForbiddenScripts(
  config: ArchConfig,
  options: Pick<ForbiddenScriptsOptions, 'scripts' | 'allowFiles'>,
): ForbiddenScriptsReport {
  const patterns = forbiddenScriptPatterns(options.scripts);
  if (!isInsideGitWorkTree(config.root)) {
    return {
      checked: 0,
      binary: 0,
      violations: [
        `${config.root}: not a git work tree — the repository file list cannot be taken, so nothing was checked`,
      ],
    };
  }
  const excluded = (config.excludeDirs ?? []).map(normalizeDir).filter((dir) => dir !== '');
  const files = listRepositoryFiles(config.root).filter(
    (file) => !excluded.some((dir) => file === dir || file.startsWith(`${dir}/`)),
  );
  const listed = new Set(files);
  const allowed = new Set(options.allowFiles ?? []);
  const violations = [...allowed]
    .filter((file) => !listed.has(file))
    .map((file) => `${file}: listed in allowFiles, but there is no such repository file — a stale allowance`);

  let checked = 0;
  let binary = 0;
  for (const file of files) {
    if (allowed.has(file)) {
      continue;
    }
    const bytes = readFileSync(join(config.root, file));
    if (bytes.subarray(0, FORBIDDEN_SCRIPTS_LIMITS.binaryProbeBytes).includes(0)) {
      binary += 1;
      continue;
    }
    checked += 1;
    bytes
      .toString('utf8')
      .split(/\r?\n/)
      .forEach((line, index) => {
        const first = patterns
          .map(({ script, pattern }) => ({ script, at: pattern.exec(line)?.index }))
          .filter((found): found is { script: string; at: number } => found.at !== undefined)
          .sort((a, b) => a.at - b.at)[0];
        if (first === undefined) {
          return;
        }
        const column = [...line.slice(0, first.at)].length + 1;
        const rest = [...line.slice(first.at)];
        const excerpt = `${rest.slice(0, FORBIDDEN_SCRIPTS_LIMITS.excerptLength).join('').trimEnd()}${rest.length > FORBIDDEN_SCRIPTS_LIMITS.excerptLength ? '…' : ''}`;
        violations.push(`${file}:${index + 1}:${column} — ${first.script} text: ${excerpt}`);
      });
  }
  return { checked, binary, violations: violations.sort() };
}
