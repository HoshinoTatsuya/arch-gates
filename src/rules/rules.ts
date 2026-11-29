import { resolve } from 'node:path';

import { describe, expect, it } from '@jest/globals';
import { deepFreeze } from '../deep-freeze';
import { evaluateBlockingMigrations } from '../migrations/evaluate-blocking-migrations';
import { evaluateDestructiveMigrations } from '../migrations/evaluate-destructive-migrations';
import { isUpdateRequested } from '../ratchet/is-update-requested';
import { lowerReasonedAllowlist } from '../ratchet/lower-reasoned-allowlist';
import { lowerSiteAllowlist } from '../ratchet/lower-site-allowlist';
import { normalizeAllowlist } from '../ratchet/normalize-allowlist';
import { readJsonFile } from '../ratchet/read-json-file';
import { writeRatchetFile } from '../ratchet/write-ratchet-file';
import type { GATE_CONTROLS } from '../self-check/gate-controls.constant';
import { initControlWorkTree } from '../self-check/init-control-work-tree';
import type { ArchConfig } from '../types/arch-config.type';
import type { ConstantRelation } from '../types/constant-relation.type';
import type { ForbiddenScriptsOptions } from '../types/forbidden-scripts-options.type';
import type { GateResult } from '../types/gate-result.type';
import type { PodRequirement } from '../types/pod-requirement.type';
import type { SiteAllowlist } from '../types/site-allowlist.type';
import { checkHandBuiltErrorControl, HAND_BUILT_ERROR_CONTROL_SITES } from './check-hand-built-error-control';
import { evaluateAlertRules } from './evaluate-alert-rules';
import { evaluateConstantRelations } from './evaluate-constant-relations';
import { evaluateEmptyDirectories } from './evaluate-empty-directories';
import { evaluateEnvInArtifacts } from './evaluate-env-in-artifacts';
import { evaluateForbiddenScripts } from './evaluate-forbidden-scripts';
import { evaluateHandBuiltErrors } from './evaluate-hand-built-errors';
import { evaluateOneDeclarationPerFile } from './evaluate-one-declaration-per-file';
import { evaluateOrphanSnapshots } from './evaluate-orphan-snapshots';
import { evaluatePodRequirements } from './evaluate-pod-requirements';
import { evaluateSessionSettings } from './evaluate-session-settings';
import { evaluateTestsRunInGroups } from './evaluate-tests-run-in-groups';
import { evaluateTypeCheckSuppressions } from './evaluate-type-check-suppressions';
import { evaluateWallClockInSpecs } from './evaluate-wall-clock-in-specs';
import { type NodeVersionFloorOptions, readNodeVersionFloor } from './read-node-version-floor';
import { registerGateControl } from './register-gate-control';

type RawAllowlist = Record<string, number | { count: number; reason: string }>;

interface AllowlistedRuleOptions {
  /** The allowlist path relative to the root. No file is a refusal, not an empty list. */
  readonly allowlist: string;
  /**
   * A frozen baseline of numeric entries (`{file: number}`, a path from the root) — for an
   * allowlist of the previous format: a numeric entry without a reason is allowed only
   * from the baseline and not above its number. Without a baseline each numeric entry is unexplained.
   * `ARCH_UPDATE=1` lowers the baseline too.
   */
  readonly legacyBaseline?: string;
  /** The minimum length of an entry reason (30 by default). */
  readonly minReasonLength?: number;
  /** The lower bound of the sample: "zero violations" on an empty sample is indistinguishable from a correct tree. */
  readonly minSample: number;
  /** Which files to judge (by default production code or specs, depending on the rule). */
  readonly include?: (file: string) => boolean;
}

/**
 * The common shape of a gate with an allowlist: the sample did not degenerate, it is clean outside the allowances,
 * there are no stale and unexplained entries. `ARCH_UPDATE=1` only LOWERS
 * the allowances to the actual state — the command does not add a new offender (that is an edit of the file
 * by hand, visible in the diff).
 */
const allowlistedGate = (
  title: string,
  config: ArchConfig,
  options: AllowlistedRuleOptions,
  evaluate: (allowlist: ReturnType<typeof normalizeAllowlist>) => GateResult & {
    readonly actual: Readonly<Record<string, number>>;
  },
  legacyNumbers: boolean,
  control?: {
    readonly name: keyof typeof GATE_CONTROLS;
    readonly judge: (config: ArchConfig) => readonly string[];
  },
): void => {
  describe(title, () => {
    if (control !== undefined) {
      registerGateControl(control.name, control.judge);
    }
    const raw = readJsonFile<RawAllowlist>(config, options.allowlist);
    const baseline =
      options.legacyBaseline === undefined
        ? {}
        : readJsonFile<Record<string, number>>(config, options.legacyBaseline);
    const allowlist = normalizeAllowlist(raw, legacyNumbers ? baseline : {});
    const result = evaluate(allowlist);

    if (isUpdateRequested()) {
      const lowered = lowerReasonedAllowlist(allowlist, result.actual);
      const keepNumbers = legacyNumbers && Object.values(raw).every((entry) => typeof entry === 'number');
      writeRatchetFile(
        config,
        options.allowlist,
        keepNumbers
          ? Object.fromEntries(Object.entries(lowered).map(([file, entry]) => [file, entry.count]))
          : lowered,
      );
      if (options.legacyBaseline !== undefined) {
        // The baseline only goes down: an entry that is no longer in the allowlist goes away.
        writeRatchetFile(
          config,
          options.legacyBaseline,
          Object.fromEntries(
            Object.entries(baseline)
              .map(([file, count]): [string, number] => [file, Math.min(count, lowered[file]?.count ?? 0)])
              .filter(([, count]) => count > 0),
          ),
        );
      }
    }

    it('the sample did not degenerate', () => {
      expect(result.sampleSize).toBeGreaterThan(options.minSample);
    });

    it('no violations outside the allowance list', () => {
      expect(result.violations).toEqual([]);
    });

    it('the allowance list contains no stale entries', () => {
      expect(result.stale).toEqual([]);
    });

    it('every allowance names a reason', () => {
      expect(result.unexplained).toEqual([]);
    });
  });
};

/**
 * Gate factories: each one registers describe/it in the project's spec. The logic is
 * in the `evaluate*` functions (they can be called without jest too).
 */
export const rules = {
  /**
   * One file — one entity (production code). The allowlist is `{file: {count,
   * reason}}`; the previous `{file: number}` only from the frozen baseline
   * `legacyBaseline`.
   */
  oneDeclarationPerFile(config: ArchConfig, options: AllowlistedRuleOptions): void {
    allowlistedGate(
      'architecture: one file — one entity',
      config,
      options,
      (allowlist) =>
        evaluateOneDeclarationPerFile(config, allowlist, options.include, options.minReasonLength),
      true,
      {
        name: 'oneDeclarationPerFile',
        judge: (control) => evaluateOneDeclarationPerFile(control, {}).violations,
      },
    );
  },

  /** Specs do not measure duration with the real clock. The allowlist is `{file: {count, reason}}`. */
  specsDoNotTimeWithWallClock(config: ArchConfig, options: AllowlistedRuleOptions): void {
    allowlistedGate(
      'architecture: specs do not measure duration with the real clock',
      config,
      options,
      (allowlist) => evaluateWallClockInSpecs(config, allowlist, options.include, options.minReasonLength),
      false,
      {
        name: 'specsDoNotTimeWithWallClock',
        judge: (control) => evaluateWallClockInSpecs(control, {}).violations,
      },
    );
  },

  /**
   * There are no empty directories under the source directories. `respectExcludeDirs`:
   * do not walk `ArchConfig.excludeDirs` either (off by default: the previous
   * answer).
   */
  noEmptyDirectories(
    config: ArchConfig,
    options: { readonly minVisited: number; readonly respectExcludeDirs?: boolean },
  ): void {
    describe('architecture: no empty directories in the sources', () => {
      const { visited, violations } = evaluateEmptyDirectories(config, options);
      registerGateControl('noEmptyDirectories', (control) => evaluateEmptyDirectories(control).violations);

      it('the sample did not degenerate: the tree was walked', () => {
        expect(visited).toBeGreaterThan(options.minVisited);
      });

      it('there is not a single empty directory', () => {
        expect(violations).toEqual([]);
      });
    });
  },

  /**
   * Type checking is not turned off by a directive. `tsconfigs` is `{config: minimum
   * files}`: each configuration with which typecheck runs, and the lower bound
   * of its sample. `mustInclude` are paths that the sample must see (specs,
   * scripts, the test harness).
   */
  typeCheckNotSuppressed(
    config: ArchConfig,
    options: {
      readonly tsconfigs: Readonly<Record<string, number>>;
      readonly mustInclude?: readonly string[];
      readonly exclude?: (file: string) => boolean;
      /** Sources outside all tsconfigs allowed with a reason: `{path or directory: reason}`. */
      readonly allowUnchecked?: Readonly<Record<string, string>>;
      readonly minReasonLength?: number;
    },
  ): void {
    describe('architecture: type checking is not turned off by a directive', () => {
      const { filesByConfig, violations, uncovered, stale, unexplained } = evaluateTypeCheckSuppressions(
        config,
        Object.keys(options.tsconfigs),
        options.exclude,
        {
          ...(options.allowUnchecked === undefined ? {} : { allowUnchecked: options.allowUnchecked }),
          ...(options.minReasonLength === undefined ? {} : { minReasonLength: options.minReasonLength }),
        },
      );

      registerGateControl('typeCheckNotSuppressed', (control) => {
        const result = evaluateTypeCheckSuppressions(control, ['tsconfig.json']);
        return [...result.violations, ...result.uncovered];
      });

      it('every source is checked by at least one tsconfig: exclude is a suppression too', () => {
        expect(uncovered).toEqual([]);
      });

      it('the allowances of unchecked sources are not stale and are explained', () => {
        expect({ stale, unexplained }).toEqual({ stale: [], unexplained: [] });
      });

      it('the sample is the files of each type-check run', () => {
        for (const [tsconfig, minimum] of Object.entries(options.tsconfigs)) {
          const files = filesByConfig[tsconfig]?.length ?? 0;
          expect({ tsconfig, files, enough: files > minimum }).toEqual({ tsconfig, files, enough: true });
        }
        const all = new Set(Object.values(filesByConfig).flat());
        for (const path of options.mustInclude ?? []) {
          expect({ path, sampled: all.has(path) }).toEqual({ path, sampled: true });
        }
      });

      it('no checked file contains the ts-nocheck and ts-ignore suppression directives', () => {
        expect(violations).toEqual([]);
      });
    });
  },

  /**
   * An error built by hand (`Error` and descendants, by the compiler's types) in
   * production code — only by an allowance with a reason, BY SITES (`Class.method`).
   * The allowlist is `{file: {reason, sites: {site: number}}}`. A control example
   * of all forms runs through the same build under `controlPath` (in memory).
   */
  handBuiltErrorsOffWire(
    config: ArchConfig,
    options: AllowlistedRuleOptions & {
      readonly tsconfig?: string;
      readonly minReasonLength?: number;
      /** The control example path from the root (the file lives in memory, it is not written to disk). */
      readonly controlPath?: string;
    },
  ): void {
    describe('architecture: an error built by hand — only by an allowance with a reason', () => {
      const allowlist = readJsonFile<SiteAllowlist>(config, options.allowlist);
      const result = evaluateHandBuiltErrors(config, allowlist, options);

      if (isUpdateRequested()) {
        writeRatchetFile(config, options.allowlist, lowerSiteAllowlist(allowlist, result.actual));
      }

      it('the control example: each form is found by the same build, the allowed ones are not', () => {
        const controlPath =
          options.controlPath ??
          `${config.sourceRoots?.[0] ?? 'src'}/arch-gates-control/hand-built-errors.ts`;
        const control = checkHandBuiltErrorControl(config, controlPath, options.tsconfig);
        expect(control.diagnostics).toEqual([]);
        expect(control.sites).toEqual(HAND_BUILT_ERROR_CONTROL_SITES);
      });

      it('the sample did not degenerate', () => {
        expect(result.sampleSize).toBeGreaterThan(options.minSample);
      });

      it('each judged file is visible to the build program', () => {
        expect(result.outsideProgram).toEqual([]);
      });

      it('no violations outside the allowance list', () => {
        expect(result.violations).toEqual([]);
      });

      it('the allowance list contains no stale entries', () => {
        expect(result.stale).toEqual([]);
      });

      it('every allowance names a reason', () => {
        expect(result.unexplained).toEqual([]);
      });
    });
  },

  /**
   * Node not below the floor (24 by default) in all pins: Dockerfile (FROM,
   * ARG, nodesource), compose, GitLab CI, `.nvmrc`/`.node-version`/
   * `.tool-versions`, `engines.node`, `devEngines.runtime`, `@types/node`;
   * an installation with an incompatible Node is a refusal. `minPins` is the lower bound of the number
   * of pins found.
   */
  /**
   * Node not below the floor in all pins — the full parsing of `readNodeVersionFloor`
   * (Dockerfile stages, CI jobs and includes, compose, engines and devEngines,
   * `@types/node` with the lock file, version files, engineStrict). Before 0.4 the rule
   * went through the simplified `evaluateNodeVersionFloor`, which did not look at `@types/node`
   * in the lock file: for a consumer it let Node 25 types through with
   * the floor 24 (external audit 13.11.2026). The `excludeDirs` directories
   * of the configuration are not judged (a vendored client has its own policy).
   */
  nodeVersionFloor(
    config: ArchConfig,
    options: Omit<NodeVersionFloorOptions, 'skipDirs'> & { readonly minPins: number },
  ): void {
    describe(`architecture: Node not below ${options.floor ?? 24} in all pins`, () => {
      const report = readNodeVersionFloor(config, { ...options, skipDirs: config.excludeDirs ?? [] });

      it('the sample did not degenerate: pins were found', () => {
        expect(report.pinFiles.length).toBeGreaterThan(options.minPins);
      });

      it.each(Object.keys(report.violations) as (keyof typeof report.violations)[])(
        '%s: every pin is not below the floor, an incompatible Node is an installation refusal',
        (kind) => {
          expect(report.violations[kind]).toEqual([]);
        },
      );
    });
  },

  /**
   * Tests only in groups: every jest call in scripts and hooks goes through
   * `jest-groups` or is targeted with `--maxWorkers≤2`; the jest configuration sets
   * `maxWorkers≤2`. `minCalls` is the lower bound of the jest calls found.
   */
  testsRunInGroups(
    config: ArchConfig,
    options: Parameters<typeof evaluateTestsRunInGroups>[1] & { readonly minCalls: number },
  ): void {
    describe('architecture: tests run only in groups', () => {
      const result = evaluateTestsRunInGroups(config, options);
      registerGateControl(
        'testsRunInGroups',
        (control) => evaluateTestsRunInGroups(control, { hooks: [] }).violations,
      );

      it('the sample did not degenerate: jest calls were found, and at least one goes through jest-groups', () => {
        expect(result.sampleSize).toBeGreaterThan(options.minCalls);
        expect(result.grouped).toBeGreaterThan(0);
      });

      it('a full suite only through jest-groups, workers not above the limit', () => {
        expect(result.violations).toEqual([]);
      });

      it('the allowances of a direct full run are not stale and are explained', () => {
        expect({ stale: result.stale, unexplained: result.unexplained }).toEqual({
          stale: [],
          unexplained: [],
        });
      });
    });
  },

  /**
   * Destructive DDL in drizzle migrations — only with an allowlist entry and a
   * reason (`evaluateDestructiveMigrations`). Paths are from the root (an absolute one
   * is accepted too). The allowlist is `[{migration, operation, objects, reason}]`;
   * no file is a refusal of the suite, not an empty list. The sample floors are strictly
   * greater (like `minSample`): `minMigrations`, `minStatements` and, for a project
   * that has findings, `minFindings`. `ARCH_UPDATE=1` does not lower this allowlist:
   * a stale entry is removed by hand, together with its reason.
   */
  destructiveMigrations(
    config: ArchConfig,
    options: {
      readonly migrationsFolder: string;
      readonly allowlist: string;
      readonly drizzleFrom?: string;
      readonly minReasonLength?: number;
      readonly minMigrations: number;
      readonly minStatements: number;
      readonly minFindings?: number;
    },
  ): void {
    describe('architecture: destructive DDL in migrations — only with a reason', () => {
      const report = evaluateDestructiveMigrations({
        migrationsFolder: resolve(config.root, options.migrationsFolder),
        allowlist: readJsonFile<unknown>(config, options.allowlist),
        allowlistPath: options.allowlist,
        ...(options.drizzleFrom === undefined
          ? {}
          : { drizzleFrom: resolve(config.root, options.drizzleFrom) }),
        ...(options.minReasonLength === undefined ? {} : { minReasonLength: options.minReasonLength }),
      });

      it('migrations were read by the drizzle migrator and the sample did not degenerate', () => {
        expect(report.readFailure).toBeNull();
        expect(report.migrations.length).toBeGreaterThan(options.minMigrations);
        expect(report.statementCount).toBeGreaterThan(options.minStatements);
        expect(report.findings.length).toBeGreaterThan(options.minFindings ?? -1);
      });

      it('every migration statement is classified', () => {
        expect(report.unclassified).toEqual([]);
      });

      it('an operation that requires a reason is written in the allowlist', () => {
        expect(report.missing).toEqual([]);
      });

      it('the allowlist has no stale and repeated entries', () => {
        expect({ stale: report.stale, repeated: report.repeated }).toEqual({ stale: [], repeated: [] });
      });

      it('each entry: a migration from the journal, a known operation, objects and a reason', () => {
        expect(report.invalid).toEqual([]);
      });
    });
  },

  /**
   * Blocking DDL in drizzle migrations (`evaluateBlockingMigrations`) — only
   * with an entry and a reason. The shape of entries and checks is as in `destructiveMigrations`.
   */
  blockingMigrations(
    config: ArchConfig,
    options: {
      readonly migrationsFolder: string;
      readonly allowlist: string;
      readonly drizzleFrom?: string;
      readonly minReasonLength?: number;
      readonly minMigrations: number;
      readonly minStatements: number;
    },
  ): void {
    describe('architecture: blocking DDL in migrations — only with a reason', () => {
      const report = evaluateBlockingMigrations({
        migrationsFolder: resolve(config.root, options.migrationsFolder),
        allowlist: readJsonFile<unknown>(config, options.allowlist),
        allowlistPath: options.allowlist,
        ...(options.drizzleFrom === undefined
          ? {}
          : { drizzleFrom: resolve(config.root, options.drizzleFrom) }),
        ...(options.minReasonLength === undefined ? {} : { minReasonLength: options.minReasonLength }),
      });

      it('migrations were read by the drizzle migrator and the sample did not degenerate', () => {
        expect(report.readFailure).toBeNull();
        expect(report.migrations.length).toBeGreaterThan(options.minMigrations);
        expect(report.statementCount).toBeGreaterThan(options.minStatements);
      });

      it('every statement is parsed', () => {
        expect(report.unclassified).toEqual([]);
      });

      it('a blocking operation is written in the allowlist with a reason', () => {
        expect(report.missing).toEqual([]);
      });

      it('the allowlist has no stale, repeated and wrongly shaped entries', () => {
        expect({ stale: report.stale, repeated: report.repeated, invalid: report.invalid }).toEqual({
          stale: [],
          repeated: [],
          invalid: [],
        });
      });
    });
  },

  /**
   * A session `SET` without `LOCAL` and `set_config(…, false)` in production code —
   * under a pooler the value moves to the neighbouring client. The allowlist is
   * `{file: {count, reason}}`.
   */
  sessionSettingsUnderPooler(config: ArchConfig, options: AllowlistedRuleOptions): void {
    allowlistedGate(
      'architecture: session settings — only SET LOCAL',
      config,
      options,
      (allowlist) => evaluateSessionSettings(config, allowlist, options.include, options.minReasonLength),
      false,
      {
        name: 'sessionSettingsUnderPooler',
        judge: (control) => evaluateSessionSettings(control, {}).violations,
      },
    );
  },

  /** There are no jest snapshots without a spec next to them: `jest --ci` fails on them with green tests. */
  orphanSnapshots(config: ArchConfig, options: { readonly minSnapshots: number }): void {
    describe('architecture: every jest snapshot has a spec', () => {
      const result = evaluateOrphanSnapshots(config);
      registerGateControl('orphanSnapshots', (control) => evaluateOrphanSnapshots(control).violations);

      it('the sample did not degenerate: snapshots were found', () => {
        expect(result.snapshots).toBeGreaterThan(options.minSnapshots);
      });

      it('there are no orphaned snapshots', () => {
        expect(result.violations).toEqual([]);
      });
    });
  },

  /**
   * The repository is in one human language except the declared translations: no character of
   * the forbidden `scripts` (Unicode script names, `['Cyrillic']`) in any repository text file
   * outside `allowFiles` (`['README.ru.md']`) and `ArchConfig.excludeDirs`. Outside a git work
   * tree, with an empty or invalid `scripts` list, or with an allowance for a missing file the
   * rule fails (`evaluateForbiddenScripts`).
   */
  noForbiddenScripts(config: ArchConfig, options: ForbiddenScriptsOptions): void {
    describe(`architecture: no ${options.scripts.join(', ')} text outside the declared translations`, () => {
      const result = evaluateForbiddenScripts(config, options);
      registerGateControl('noForbiddenScripts', (control) => {
        initControlWorkTree(control.root);
        return evaluateForbiddenScripts(control, { scripts: ['Cyrillic'], allowFiles: ['README.ru.md'] })
          .violations;
      });

      it('the sample did not degenerate: repository text files were checked', () => {
        expect(result.checked).toBeGreaterThan(options.minFiles);
      });

      it('no forbidden script outside the allowed files', () => {
        expect(result.violations).toEqual([]);
      });
    });
  },

  /** Relations of constants from different modules: greater and (with `maxRatio`) not much greater. */
  constantRelations(config: ArchConfig, options: { readonly relations: readonly ConstantRelation[] }): void {
    describe('architecture: relations of constants from different modules', () => {
      const result = evaluateConstantRelations(config, options.relations);
      registerGateControl(
        'constantRelations',
        (control) =>
          evaluateConstantRelations(control, [
            {
              name: 'control',
              greater: { file: 'src/lock.ts', name: 'LOCK_MS' },
              lesser: { file: 'src/task.ts', name: 'TASK_MS' },
              maxRatio: 2,
            },
          ]).violations,
      );

      it('the sample did not degenerate: each relation is evaluated', () => {
        expect(options.relations.length).toBeGreaterThan(0);
        expect(result.checked).toBe(options.relations.length);
      });

      it('each relation holds', () => {
        expect(result.violations).toEqual([]);
      });
    });
  },

  /**
   * Alerting rules: each metric of the code is covered by a rule or written as
   * "observe only" with a reason; the syntax is `promtool check rules`.
   * promtool not found makes the syntax check RED with the reason "not checked".
   */
  alertRules(
    config: ArchConfig,
    options: Parameters<typeof evaluateAlertRules>[1] & {
      readonly minMetrics: number;
      readonly minRules: number;
    },
  ): void {
    describe('architecture: alerting rules cover the metrics and are parsed by promtool', () => {
      const result = evaluateAlertRules(config, options);
      registerGateControl('alertRules', (control) => {
        const verdict = evaluateAlertRules(control, {
          rulesFiles: ['rules.yml'],
          loadYaml: options.loadYaml,
          promtool: [process.execPath, '-e', ''],
        });
        return [...verdict.uncovered, ...verdict.problems];
      });

      it('the sample did not degenerate: metrics and rules were found', () => {
        expect(result.metrics.length).toBeGreaterThan(options.minMetrics);
        expect(result.rules).toBeGreaterThan(options.minRules);
      });

      it('each metric is covered by a rule or written as "observe only"', () => {
        expect({ uncovered: result.uncovered, problems: result.problems }).toEqual({
          uncovered: [],
          problems: [],
        });
      });

      it('the "observe only" entries are not stale and are explained', () => {
        expect({ stale: result.stale, unexplained: result.unexplained }).toEqual({
          stale: [],
          unexplained: [],
        });
      });

      it('rule syntax: promtool check rules', () => {
        expect({ syntax: result.syntax, output: result.syntax === 'ok' ? '' : result.syntaxOutput }).toEqual({
          syntax: 'ok',
          output: '',
        });
      });
    });
  },

  /** A required environment variable (from the validator) is set in each delivery artifact. */
  envInArtifacts(config: ArchConfig, options: Parameters<typeof evaluateEnvInArtifacts>[1]): void {
    describe('architecture: required environment variables — in each delivery artifact', () => {
      const result = evaluateEnvInArtifacts(config, options);
      registerGateControl(
        'envInArtifacts',
        (control) =>
          evaluateEnvInArtifacts(control, {
            validator: { file: 'src/env.ts', symbol: 'REQUIRED' },
            artifacts: ['.env.example'],
            loadYaml: options.loadYaml,
          }).violations,
      );

      it('the sample did not degenerate: the variables are read from the validator, the artifacts are named', () => {
        expect(result.required.length).toBeGreaterThan(0);
        expect(result.artifacts).toBeGreaterThan(0);
      });

      it('each required variable is present in each artifact', () => {
        expect(result.violations).toEqual([]);
      });
    });
  },

  /** Platform requirements on each pod of a release — including hooks, jobs and sidecars. */
  podRequirements(
    config: ArchConfig,
    options: {
      readonly manifests: readonly string[];
      readonly loadYaml: (text: string) => unknown;
      readonly require?: readonly PodRequirement[];
      readonly minPods: number;
    },
  ): void {
    describe('architecture: platform requirements — on each pod of a release', () => {
      const result = evaluatePodRequirements(config, options);
      registerGateControl(
        'podRequirements',
        (control) =>
          evaluatePodRequirements(control, { manifests: ['rendered.yaml'], loadYaml: options.loadYaml })
            .violations,
      );

      it('the sample did not degenerate: pods were found', () => {
        expect(result.pods.length).toBeGreaterThan(options.minPods);
      });

      it('the requirements are met on each pod and container', () => {
        expect(result.violations).toEqual([]);
      });
    });
  },
};

// The rules object is shared by the process: substituting `rules.<rule>` in any dependency would turn the gate off.
deepFreeze(rules);
