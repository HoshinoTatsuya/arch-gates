import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { listSourceFiles } from '../files/list-source-files';
import { orderedVerdicts } from '../ratchet/ordered-verdicts';
import { filesOfTsconfig } from '../typecheck/files-of-tsconfig';
import { findSuppressionLines } from '../typecheck/find-suppression-lines';
import type { ArchConfig } from '../types/arch-config.type';

/**
 * The ts-nocheck / ts-ignore directives (with the @ prefix) in files that the compiler takes into checking by
 * each of the configurations. One directive zeroed the strict ratchet and the zone
 * (found by a review): typecheck, lint and the gates stayed green.
 *
 * The sample is the root files of the configuration (`fileNames` of the tsconfig parse), not
 * all files of the program: the `.d.ts` of dependencies do not get here (the compiler does not let
 * include patterns into node_modules).
 *
 * Coverage (`uncovered`): a source under the source directories
 * (`listSourceFiles`) that NO configuration takes is the same
 * suppression, only for a directory: `exclude: ["src/legacy"]` in tsconfig
 * turns off type checking more reliably than a directive and bypassing it. An allowance is
 * `allowUnchecked: {path or directory: reason}` (the reason is not shorter than
 * `minReasonLength`, 30 by default); an entry with nothing to hide is
 * stale.
 */
export function evaluateTypeCheckSuppressions(
  config: ArchConfig,
  tsconfigs: readonly string[],
  exclude: (file: string) => boolean = () => false,
  options: {
    readonly allowUnchecked?: Readonly<Record<string, string>>;
    readonly minReasonLength?: number;
  } = {},
): {
  readonly filesByConfig: Readonly<Record<string, readonly string[]>>;
  readonly violations: readonly string[];
  readonly uncovered: readonly string[];
  readonly stale: readonly string[];
  readonly unexplained: readonly string[];
} {
  const filesByConfig = Object.fromEntries(
    tsconfigs.map((tsconfig) => [tsconfig, filesOfTsconfig(config, tsconfig)]),
  );
  const files = [...new Set(Object.values(filesByConfig).flat())].filter((file) => !exclude(file)).sort();
  // A file that the configuration names but that cannot be read (`files` with
  // a missing path, deleted between parsing the configuration and reading) is
  // a "not read" violation, not an exception that brings the gate down with a stack, and not
  // a skip: "did not look" does not equal "no directives".
  const violations = files.flatMap((file) => {
    let text: string;
    try {
      text = readFileSync(join(config.root, file), 'utf8');
    } catch (error) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'error';
      return [`${file}: type-check file not read (${code})`];
    }
    return findSuppressionLines(text).map((line) => `${file}:${line}`);
  });

  const allowUnchecked = options.allowUnchecked ?? {};
  const covers = (key: string, file: string): boolean =>
    file === key || file.startsWith(`${key.replace(/\/$/, '')}/`);
  const checked = new Set(Object.values(filesByConfig).flat());
  const used = new Set<string>();
  const uncovered = listSourceFiles(config)
    .filter((file) => !checked.has(file))
    .filter((file) => {
      const key = Object.keys(allowUnchecked).find((candidate) => covers(candidate, file));
      if (key !== undefined) {
        used.add(key);
      }
      return key === undefined;
    });
  const minReasonLength = options.minReasonLength ?? 30;
  return {
    filesByConfig,
    violations,
    uncovered,
    stale: Object.keys(allowUnchecked).filter((key) => !used.has(key)),
    unexplained: orderedVerdicts(allowUnchecked, minReasonLength),
  };
}
