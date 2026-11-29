import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { findDeclaredMetrics } from '../alerting/find-declared-metrics';
import { parseSourceFile } from '../ast/parse-source-file';
import { failureText } from '../errors/failure-text';
import { listSourceFiles } from '../files/list-source-files';
import { orderedVerdicts } from '../ratchet/ordered-verdicts';
import type { ArchConfig } from '../types/arch-config.type';
import { isProductionFile } from './is-production-file';

/**
 * Prometheus alerting rules — two assertions, and they are about different things:
 *  - COVERAGE: each metric declared in production code (`findDeclaredMetrics`)
 *    occurs in the expression of at least one rule (`alert`/`record`; with the suffixes
 *    `_total`, `_bucket`, `_count`, `_sum`, a unit) or is written in
 *    `observeOnly` with a reason ("observe only"). A metric name that is not a literal is a
 *    violation: coverage cannot be checked;
 *  - SYNTAX: `promtool check rules` — Prometheus rejects a rules file
 *    AS A WHOLE, one typo removes all alerts of the file. promtool not found gives
 *    `syntax: 'unchecked'`, not "ok": what is unchecked does not look checked.
 *    `promtool` is the launch command (`['docker', 'run', …, 'promtool']`), the files
 *    are passed as paths from the root, the working directory is the root.
 */
export function evaluateAlertRules(
  config: ArchConfig,
  options: {
    readonly rulesFiles: readonly string[];
    readonly loadYaml: (text: string) => unknown;
    readonly observeOnly?: Readonly<Record<string, string>>;
    readonly include?: (file: string) => boolean;
    readonly promtool?: readonly string[];
    readonly minReasonLength?: number;
  },
): {
  readonly metrics: readonly string[];
  readonly rules: number;
  readonly uncovered: readonly string[];
  readonly problems: readonly string[];
  readonly stale: readonly string[];
  readonly unexplained: readonly string[];
  readonly syntax: 'ok' | 'unchecked' | 'failed';
  readonly syntaxOutput: string;
} {
  const problems: string[] = [];
  const metrics = new Set<string>();
  for (const file of listSourceFiles(config).filter(options.include ?? isProductionFile)) {
    const declared = findDeclaredMetrics(parseSourceFile(config, file));
    for (const name of declared.names) {
      metrics.add(name.replaceAll('.', '_'));
    }
    problems.push(
      ...declared.dynamic.map(
        (line) => `${file}:${line}: the metric name is not a literal — rule coverage cannot be checked`,
      ),
    );
  }

  const tokens = new Set<string>();
  let rules = 0;
  for (const file of options.rulesFiles) {
    let document: unknown;
    try {
      document = options.loadYaml(readFileSync(join(config.root, file), 'utf8'));
    } catch (error) {
      problems.push(`${file}: not read — ${failureText(error)}`);
      continue;
    }
    const root = document as { groups?: unknown; spec?: { groups?: unknown } } | null;
    const groups = root?.groups ?? root?.spec?.groups;
    if (!Array.isArray(groups)) {
      problems.push(`${file}: no groups — this is not a Prometheus rules file`);
      continue;
    }
    for (const group of groups) {
      for (const rule of Array.isArray((group as { rules?: unknown }).rules)
        ? (group as { rules: unknown[] }).rules
        : []) {
        const expr = (rule as { expr?: unknown }).expr;
        if (typeof expr !== 'string' && typeof expr !== 'number') {
          problems.push(`${file}: a rule without expr`);
          continue;
        }
        rules += 1;
        for (const token of String(expr).match(/[A-Za-z_:][A-Za-z0-9_:]*/g) ?? []) {
          tokens.add(token);
        }
      }
    }
  }
  const SUFFIX = /^(?:_(?:seconds|milliseconds|ms|bytes|ratio))?(?:_(?:total|bucket|count|sum|created))?$/;
  const covered = (metric: string): boolean =>
    [...tokens].some((token) => token.startsWith(metric) && SUFFIX.test(token.slice(metric.length)));
  const observeOnly = options.observeOnly ?? {};
  const minReasonLength = options.minReasonLength ?? 30;
  const uncovered = [...metrics]
    .filter((metric) => !covered(metric) && observeOnly[metric] === undefined)
    .sort();
  const stale = Object.keys(observeOnly).filter((metric) => !metrics.has(metric) || covered(metric));
  const unexplained = orderedVerdicts(observeOnly, minReasonLength);

  const [command, ...prefix] = options.promtool ?? ['promtool'];
  const run = spawnSync(command ?? 'promtool', [...prefix, 'check', 'rules', ...options.rulesFiles], {
    cwd: config.root,
    encoding: 'utf8',
  });
  const missing = run.error !== undefined && (run.error as NodeJS.ErrnoException).code === 'ENOENT';
  const syntax = missing ? 'unchecked' : run.status === 0 ? 'ok' : 'failed';
  const syntaxOutput = missing
    ? `${command ?? 'promtool'} not found — the rule syntax is NOT checked`
    : `${run.stdout ?? ''}${run.stderr ?? ''}`.trim();
  return {
    metrics: [...metrics].sort(),
    rules,
    uncovered,
    problems,
    stale,
    unexplained,
    syntax,
    syntaxOutput,
  };
}
