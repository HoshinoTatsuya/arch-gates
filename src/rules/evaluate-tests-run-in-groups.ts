import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { orderedVerdicts } from '../ratchet/ordered-verdicts';
import { findProgramCalls } from '../shell/find-program-calls';
import { programNameOf } from '../shell/program-name-of';
import { staticWordText } from '../shell/static-word-text';
import type { ProgramCall } from '../shell/types/program-call.type';
import type { ArchConfig } from '../types/arch-config.type';
import type { GateResult } from '../types/gate-result.type';
import { configArgOf } from './jest-invocation/config-arg-of';
import { dirOf } from './jest-invocation/dir-of';
import { JEST_INVOCATION } from './jest-invocation/jest-invocation.constant';
import { listTestFiles } from './jest-invocation/list-test-files';
import { maxWorkersOfScript } from './jest-invocation/max-workers-of-script';
import { parseJestArgs } from './jest-invocation/parse-jest-args';
import { patternNarrows } from './jest-invocation/pattern-narrows';
import { readJestCliOptions } from './jest-invocation/read-jest-cli-options';
import { workersOf } from './jest-invocation/workers-of';

/**
 * Tests only in groups: every jest call in the `scripts` of each given
 * package.json and in each hook file goes through `jest-groups`, or it is a
 * targeted run whose workers do not exceed the limit (by a flag or, without a
 * flag, by a limited configuration). The project's jest configuration
 * sets `maxWorkers` not above the limit: without it jest takes the number of cores and any
 * run bypassing the scripts brings the machine down.
 *
 * A call is looked for over the script's parse TREE (`findProgramCalls`): jest and
 * jest-groups only in program position (after assignments, `env`, `npx`,
 * `pnpm exec`, `node <path to jest>`…), in subshells, `$(…)`, `sh -c '…'`.
 * A script that is not parsed and a command whose program is a substitution (`$J`)
 * are a "not parsed" violation, not "no jest".
 *
 * The jest arguments are read with the flag table of the PROJECT's jest (`readJestCliOptions`):
 * kebab-case, `-w16`, `--bail 1` (the positional `1`), an unknown flag is "not
 * parsed". A run is targeted only if the selection pattern narrows it by
 * VALUE (`patternNarrows`): `""`, `$F`, `.`, `1`, a pattern that every test
 * matches are the full suite; `-t` does not narrow the selection.
 */
export function evaluateTestsRunInGroups(
  config: ArchConfig,
  options: {
    /** Hook files and local CI scripts from the root (`check.sh`, `.husky/pre-commit`). A missing one is a violation. */
    readonly hooks: readonly string[];
    /** The package.json files whose scripts are judged. The root one by default. */
    readonly manifests?: readonly string[];
    readonly maxWorkers?: number;
    /** The limit of tests in a group for `JEST_GROUP_MAX_TESTS` (300 by default — the runner's limit). */
    readonly maxGroupTests?: number;
    /**
     * A direct full run allowed per place (`package.json › scripts.test:cov`)
     * with a reason: coverage is not merged between groups. The worker limit stays.
     */
    readonly allowFullRun?: Readonly<Record<string, string>>;
  },
): GateResult & { readonly grouped: number; readonly jestCli: 'project' | 'snapshot' } {
  const maxWorkers = options.maxWorkers ?? 2;
  const maxGroupTests = options.maxGroupTests ?? 300;
  const violations: string[] = [];
  const allowFullRun = options.allowFullRun ?? {};
  const usedAllowances = new Set<string>();
  const jestCli = readJestCliOptions(config.root);
  let testFiles: readonly string[] | undefined;
  const testFilesOf = (): readonly string[] => {
    testFiles ??= listTestFiles(config.root, config.excludeDirs ?? []);
    return testFiles;
  };
  let found = 0;
  let grouped = 0;

  /**
   * The project's JSON (package.json, jest.config.json). Not parsed is a "not parsed"
   * violation (once per file), not an exception that brings down the whole gate,
   * and not an empty object that would pass for "no ceiling" or "no scripts".
   */
  const unparsed = new Set<string>();
  const parseJsonOf = (file: string, text: string): { readonly ok: boolean; readonly value: unknown } => {
    try {
      return { ok: true, value: JSON.parse(text) };
    } catch (error) {
      if (!unparsed.has(file)) {
        unparsed.add(file);
        violations.push(
          `${file}: JSON not parsed — ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      return { ok: false, value: undefined };
    }
  };
  const fieldOf = (value: unknown, field: string): unknown =>
    typeof value === 'object' && value !== null && field in value
      ? (value as Record<string, unknown>)[field]
      : undefined;
  /** A ceiling is an integer not above the limit; the string `"2"` (JSON) too, `""`, `"50%"`, `null` are not. */
  const isCap = (configured: unknown): boolean =>
    (typeof configured === 'number' || typeof configured === 'string') &&
    /^\d+$/.test(String(configured).trim()) &&
    Number(configured) <= maxWorkers;

  /** The worker ceiling in a jest configuration file (JSON by the field, JS/TS by AST). */
  const capOfFile = (file: string): { configured: unknown; capped: boolean } => {
    const text = readFileSync(join(config.root, file), 'utf8');
    const configured = file.endsWith('.json')
      ? fieldOf(parseJsonOf(file, text).value, 'maxWorkers')
      : maxWorkersOfScript(file, text);
    return { configured, capped: isCap(configured) };
  };

  /** The jest configuration next to package.json: where it is and whether a worker ceiling not above the limit is set. */
  const jestConfigOf = (
    manifest: string,
  ): { where: string; configured: unknown; present: boolean; capped: boolean } => {
    const parsed = existsSync(join(config.root, manifest))
      ? (parseJsonOf(manifest, readFileSync(join(config.root, manifest), 'utf8')).value as
          | { jest?: { maxWorkers?: unknown } }
          | undefined)
      : {};
    const dir = dirOf(manifest);
    const configFile = JEST_INVOCATION.configs
      .map((name) => (dir === '' ? name : `${dir}/${name}`))
      .find((name) => existsSync(join(config.root, name)));
    const fromManifest = fieldOf(parsed?.jest, 'maxWorkers');
    const { configured, capped } =
      configFile === undefined
        ? { configured: fromManifest, capped: isCap(fromManifest) }
        : capOfFile(configFile);
    return {
      where: configFile ?? `${manifest} › jest`,
      configured,
      present: configFile !== undefined || parsed?.jest !== undefined,
      capped,
    };
  };

  /**
   * A call with `--config <file>` takes the ceiling from the NAMED configuration, not from the
   * root one: `jest --config test/jest-db.json` without a worker flag brings the machine down
   * if this file has no ceiling, whatever the root one says. The path is from the directory where
   * the command runs. No file is a violation: "did not find" is not "limited".
   */
  const cappedFor = (
    where: string,
    cwd: string,
    named: string | null | undefined,
    fallback: boolean,
  ): boolean => {
    if (named === undefined) {
      return fallback;
    }
    if (named === null) {
      violations.push(`${where}: --config is set by a substitution — the worker ceiling is not determined`);
      return false;
    }
    if (named.trim().startsWith('{')) {
      // An inline configuration that does not parse is a violation at the place of the
      // call: jest will not accept it either, but the gate answers for itself.
      const inline = parseJsonOf(`${where} › --config`, named);
      return inline.ok && isCap(fieldOf(inline.value, 'maxWorkers'));
    }
    // `join` reduces `./test/x.json` to `test/x.json` by itself.
    const file = join(cwd, named);
    if (!existsSync(join(config.root, file))) {
      violations.push(`${where}: no jest configuration ${named}`);
      return false;
    }
    return capOfFile(file).capped;
  };

  /** `jest-groups`: the runner ceilings in the environment and the jest workers after `--`. */
  const judgeGroups = (where: string, call: ProgramCall): void => {
    for (const [name, limit] of Object.entries(JEST_INVOCATION.groupEnv)) {
      const word = call.env[name];
      if (word === undefined) {
        continue;
      }
      const value = staticWordText(word);
      const ceiling = limit === 'workers' ? maxWorkers : maxGroupTests;
      if (value === null || !/^\d+$/.test(value) || Number(value) > ceiling) {
        violations.push(`${where}: ${name}=${word.raw} before jest-groups is not an integer ≤${ceiling}`);
      }
    }
    const separator = call.args.findIndex((word) => staticWordText(word) === '--');
    const inner = separator === -1 ? [] : call.args.slice(separator + 1);
    const jestAt = inner.findIndex((word) => programNameOf(word) === 'jest');
    if (jestAt === -1) {
      return;
    }
    const workers = workersOf(parseJestArgs(inner.slice(jestAt + 1), jestCli.options));
    if (workers !== null && (Number.isNaN(workers) || workers > maxWorkers)) {
      violations.push(`${where}: jest-groups -- jest with workers above ${maxWorkers}`);
    }
  };

  const judgeJest = (where: string, call: ProgramCall, cwd: string, configCapped: boolean): void => {
    const parsed = parseJestArgs(call.args, jestCli.options);
    const nonRunning = JEST_INVOCATION.nonRunningOptions.some((name) =>
      (parsed.values[name] ?? []).includes('true'),
    );
    if (nonRunning && parsed.problems.length === 0) {
      return;
    }
    found += 1;
    violations.push(...parsed.problems.map((problem) => `${where}: ${problem}`));
    // Arguments that a wrapper appends at execution (`xargs jest`) are not visible from the
    // text: they do not narrow the selection.
    const patterns = [
      ...parsed.positional,
      ...JEST_INVOCATION.pathPatternOptions.flatMap((name) => parsed.values[name] ?? []),
    ];
    let narrowed = false;
    for (const pattern of patterns) {
      const verdict = patternNarrows(pattern, testFilesOf);
      if (verdict === 'invalid') {
        violations.push(`${where}: jest selection pattern "${pattern ?? ''}" is not a regular expression`);
      }
      narrowed ||= verdict === true;
    }
    const allowed = allowFullRun[where] !== undefined;
    if (allowed && !narrowed) {
      usedAllowances.add(where);
    }
    if (!allowed && !narrowed) {
      violations.push(`${where}: a full jest suite bypassing jest-groups`);
    }
    // Without a flag jest takes maxWorkers from the configuration: if it is limited (this
    // is checked separately), the flag is not required. A flag above the limit is always a violation.
    const capped = cappedFor(where, cwd, configArgOf(parsed), configCapped);
    const workers = workersOf(parsed);
    if ((workers === null && !capped) || Number.isNaN(workers) || (workers ?? 0) > maxWorkers) {
      violations.push(`${where}: jest without --maxWorkers≤${maxWorkers}`);
    }
  };

  const judgeText = (
    where: string,
    text: string,
    cwd: string,
    configCapped: boolean,
    hook: boolean,
  ): void => {
    const calls = findProgramCalls(text, ['jest', 'jest-groups']);
    if (!calls.ok) {
      violations.push(`${where}: script not parsed — ${calls.reason}`);
      return;
    }
    for (const unresolved of calls.unresolved) {
      violations.push(
        `${where}${hook ? `:${unresolved.line}` : ''}: command not parsed — ${unresolved.reason} ("${unresolved.text}")`,
      );
    }
    for (const call of calls.calls) {
      if (call.program === 'jest-groups') {
        found += 1;
        grouped += 1;
        judgeGroups(where, call);
      } else {
        judgeJest(where, call, cwd, configCapped);
      }
    }
  };

  for (const manifest of options.manifests ?? ['package.json']) {
    const path = join(config.root, manifest);
    if (!existsSync(path)) {
      violations.push(`${manifest}: no file`);
      continue;
    }
    const manifestJson = parseJsonOf(manifest, readFileSync(path, 'utf8'));
    if (!manifestJson.ok) {
      continue;
    }
    const scripts = fieldOf(manifestJson.value, 'scripts');
    const jestConfig = jestConfigOf(manifest);
    for (const [name, script] of Object.entries(
      typeof scripts === 'object' && scripts !== null ? scripts : {},
    )) {
      if (typeof script !== 'string') {
        violations.push(`${manifest} › scripts.${name}: not a string`);
        continue;
      }
      judgeText(`${manifest} › scripts.${name}`, script, dirOf(manifest), jestConfig.capped, false);
    }
    if (jestConfig.present && !jestConfig.capped) {
      violations.push(
        `${jestConfig.where}: maxWorkers is not set to a number ≤${maxWorkers} (${String(jestConfig.configured ?? 'none')})`,
      );
    }
  }

  for (const hook of options.hooks) {
    const path = join(config.root, hook);
    if (!existsSync(path)) {
      violations.push(`${hook}: no file`);
      continue;
    }
    // A hook calls jest from the root: the root configuration applies.
    judgeText(hook, readFileSync(path, 'utf8'), '', jestConfigOf('package.json').capped, true);
  }

  return {
    sampleSize: found,
    grouped,
    jestCli: jestCli.source,
    violations,
    stale: Object.keys(allowFullRun).filter((where) => !usedAllowances.has(where)),
    // A reason that is not a string (a JSON typo) is unexplained, not a TypeError.
    unexplained: orderedVerdicts(allowFullRun, 30),
  };
}
