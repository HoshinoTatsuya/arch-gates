# @hoshinotatsuya/arch-gates

[![npm](https://img.shields.io/npm/v/@hoshinotatsuya/arch-gates.svg)](https://www.npmjs.com/package/@hoshinotatsuya/arch-gates)
[![CI](https://github.com/HoshinoTatsuya/arch-gates/actions/workflows/ci.yml/badge.svg)](https://github.com/HoshinoTatsuya/arch-gates/actions/workflows/ci.yml)

[Russian version](README.ru.md) · [Changelog](CHANGELOG.md)

Architecture rules of a TypeScript project as ordinary jest specs. A rule that lives only in a
review checklist is held by nobody; a rule that is a spec fails the build. Each factory registers
a `describe` block in your spec file and checks the whole tree: one declaration per file, no
wall-clock timing in specs, no `ts-ignore`, Node not below a floor in every pin, jest only through
grouped runs, destructive and blocking DDL in drizzle migrations only with a written reason,
no session state under a transaction-mode pooler, orphan jest snapshots, relations between
constants, alert-rule coverage, required environment variables in delivery artifacts and
Kubernetes pod requirements.

Every rule follows the same principles, because each of them is a way a gate silently stops
checking:

- **The sample did not degenerate.** "No violations" sits next to "checked more than N": an empty
  sample is indistinguishable from a clean tree otherwise.
- **Ratchets only go down.** Exceptions live in a JSON allowlist; `ARCH_UPDATE=1` lowers recorded
  counts to the fact and never adds a new offender (that is a manual, reviewable edit).
- **Every exception has a reason.** A stale entry, a reason shorter than the threshold, a
  placeholder ("TODO", "FIXME", "legacy"…) or one phrase copied to several entries fails.
- **"Could not parse" is a failure, not a pass.** A missing source root, allowlist or tsconfig, an
  unparsed shell script or SQL statement is a violation.
- **The project root is explicit.** A root computed from inside `node_modules` would point into
  the package.
- **Rules check themselves.** Each factory (except the migration and Node-floor gates) first runs
  the same evaluation on a built-in control fixture: it must find the forbidden case and stay
  silent on the allowed one.

## Install

```sh
pnpm add -D @hoshinotatsuya/arch-gates @jest/globals typescript
```

| Peer | Range | Needed for |
|---|---|---|
| `typescript` | `>=5.9 <8` | rules that parse sources (on TypeScript 7 the bundled `@typescript/typescript6` is used) |
| `@jest/globals` | `>=29` (optional) | the `/rules` entry: factories register `describe`/`it` |

Install separately when you use the rule: `drizzle-orm` (migration gates; resolved from your
project), `js-yaml` (rules that read YAML take your `load` function), `promtool` (syntax check in
`alertRules`).

## Quick start

1. Describe the project layout once:

<!-- example: examples/arch.config.ts -->
```ts
// src/architecture/arch.config.ts — the project layout every rule reads.
import { resolve } from 'node:path';
import type { ArchConfig } from '@hoshinotatsuya/arch-gates';

export const ARCH: ArchConfig = {
  // Explicit repository root: a path computed from node_modules would point inside the package.
  root: resolve(__dirname, '..', '..'),
  sourceRoots: ['src'],
  // Vendored code with its own rules is skipped by path, not by name.
  excludeDirs: ['src/vendor'],
  // How ARCH_UPDATE=1 formats the ratchet files it rewrites: 'biome' (default), 'prettier' or 'none'.
  ratchetFormatter: 'none',
};
```

2. Create the allowlists you reference (start with `{}`) and a spec:

<!-- example: examples/architecture.spec.ts -->
```ts
// src/architecture/architecture.spec.ts — each factory registers its own describe/it blocks.
import { load } from 'js-yaml';
import { rules } from '@hoshinotatsuya/arch-gates/rules';
import { ARCH } from './arch.config';

// One file — one top-level declaration. Exceptions live in a JSON ratchet with a reason each:
// { "src/legacy/helpers.ts": { "count": 3, "reason": "three parsers of one wire format, split when the format is versioned" } }
rules.oneDeclarationPerFile(ARCH, {
  allowlist: 'src/architecture/one-declaration.allowlist.json',
  minSample: 50, // the rule must see MORE than 50 files, otherwise "no violations" proves nothing
});

// Specs do not measure durations with Date.now(), performance.now(), hrtime, Temporal…
rules.specsDoNotTimeWithWallClock(ARCH, {
  allowlist: 'src/architecture/wall-clock.allowlist.json',
  minSample: 10,
});

rules.noEmptyDirectories(ARCH, { minVisited: 5 });

// No ts-nocheck / ts-ignore in any file of any tsc run, and every source file is covered by a tsconfig.
rules.typeCheckNotSuppressed(ARCH, { tsconfigs: { 'tsconfig.json': 50 } });

// Every jest call in package.json scripts and hooks goes through jest-groups or is a targeted run.
rules.testsRunInGroups(ARCH, {
  hooks: ['.husky/pre-commit'],
  minCalls: 0,
});

// Node >= 24 in Dockerfiles, CI, compose, .nvmrc, engines, @types/node and the lockfile.
rules.nodeVersionFloor(ARCH, {
  loadYaml: load,
  minPins: 2,
  floor: 24,
});
```

3. Run it as any spec: `npx jest src/architecture --maxWorkers=2`. On the first run the
   `oneDeclarationPerFile` and `specsDoNotTimeWithWallClock` blocks list every offender; record
   existing ones in the allowlist with a reason, fix the rest. Later, when an offender is fixed,
   `ARCH_UPDATE=1 npx jest src/architecture` lowers the recorded count.

## Rules (`@hoshinotatsuya/arch-gates/rules`)

All thresholds (`minSample`, `minVisited`, `minPins`…) are strict lower bounds: the rule fails
unless it saw **more** than that. Paths are relative to `ArchConfig.root`.

| Factory | Checks | Options (required in bold) | Allowlist |
|---|---|---|---|
| `oneDeclarationPerFile` | production files (not specs) have one top-level declaration; `export default <expression>` counts; overloads are one | **`allowlist`**, **`minSample`**, `legacyBaseline`, `minReasonLength` (30), `include` | `{file: {count, reason}}`; a bare `{file: number}` only from a frozen `legacyBaseline` file |
| `specsDoNotTimeWithWallClock` | specs do not time with `Date.now`, `new Date`, `performance.*`, `process.hrtime`, `Temporal.Now`, `console.time*`, also under aliases | same as above | `{file: {count, reason}}` |
| `noEmptyDirectories` | no empty directories under source roots (`.DS_Store`, `.gitkeep` do not count as content) | **`minVisited`**, `respectExcludeDirs` (false) | — (no exceptions by design) |
| `typeCheckNotSuppressed` | no `ts-nocheck`/`ts-ignore` in files of each tsc run; every source file is taken by at least one tsconfig | **`tsconfigs`** `{tsconfig: minFiles}`, `mustInclude`, `exclude`, `allowUnchecked` `{path: reason}`, `minReasonLength` (30) | `allowUnchecked` |
| `handBuiltErrorsOffWire` | `Error` and subclasses constructed in production code (recognised by compiler types: subclasses, aliases, calls without `new`, `Reflect.construct`) only by an exception per site | **`allowlist`**, **`minSample`**, `tsconfig`, `minReasonLength` (30), `controlPath`, `include` | `{file: {reason, sites: {"Class.method": count}}}` |
| `nodeVersionFloor` | Node ≥ `floor` in every pin: each Dockerfile stage, GitLab CI (with local `include`, `extends`, `!reference`), GitHub Actions, CircleCI, Jenkins, compose, Kubernetes/Helm manifests, serverless runtimes, dev containers, mise, `.nvmrc`/`.node-version`/`.tool-versions`, `engines.node`, `devEngines.runtime`, `volta.node`, `@types/node` in the manifest and the lockfile, `engineStrict` | **`loadYaml`**, **`minPins`**, `floor` (24), `nodeFreeDockerfiles` `{path: reason}`, `contextSource` (`'docker-context'` \| `'repository'`), `exemptCiBuiltImages` (false), `requiredPinKinds` | — |
| `testsRunInGroups` | every jest call in `package.json` scripts and hook files goes through `jest-groups` or is a targeted run with `--maxWorkers ≤ 2`; jest config sets `maxWorkers ≤ 2`; `JEST_GROUP_WORKERS`/`JEST_GROUP_MAX_TESTS` within limits. Shell is parsed into a tree; an unparsed script or a program behind a substitution (`$J`) is a violation | **`hooks`**, **`minCalls`**, `manifests` (root `package.json`), `maxWorkers` (2), `maxGroupTests` (300), `allowFullRun` `{"package.json › scripts.x": reason}` | `allowFullRun` |
| `destructiveMigrations` | DDL that removes, narrows, renames or silently changes what the previous app version uses (`REVIEWED_MIGRATION_OPERATIONS`) in drizzle migrations only with an entry and a reason | **`migrationsFolder`**, **`allowlist`**, **`minMigrations`**, **`minStatements`**, `minFindings`, `drizzleFrom`, `minReasonLength` (60) | `[{migration, operation, objects, reason}]` |
| `blockingMigrations` | DDL that takes a long lock (`CREATE INDEX` without `CONCURRENTLY`, volatile `DEFAULT`, `GENERATED … STORED`, FK/CHECK without `NOT VALID`, `SET NOT NULL`, type change, `VACUUM FULL`… — `BLOCKING_MIGRATION_OPERATIONS`) only with an entry and a reason | same as above without `minFindings` | same |
| `sessionSettingsUnderPooler` | no session state that outlives a transaction in production TypeScript and `.sql` under source roots: `SET`/`RESET` without `LOCAL`, `set_config` without a proven `is_local = true`, temp objects without `ON COMMIT DROP`, `WITH HOLD` cursors, `PREPARE`, `LISTEN`, session advisory locks, `DISCARD`… | same as `oneDeclarationPerFile` | `{file: {count, reason}}` |
| `orphanSnapshots` | every `__snapshots__/*.snap` has its spec next to it | **`minSnapshots`** | — |
| `noForbiddenScripts` | no character of the forbidden Unicode `scripts` (`['Cyrillic']`) in any repository text file (git: tracked plus untracked and not ignored) outside `allowFiles` and `excludeDirs`; one violation per line `path:line:column`; binary files are skipped and counted; outside a git work tree, with an empty or unknown script, or with an allowance for a missing file the rule fails | **`scripts`**, **`minFiles`**, `allowFiles` (exact paths, e.g. `['README.ru.md']`) | `allowFiles` — declared translations, no reason |
| `constantRelations` | `greater > lesser` and, with `maxRatio`, `greater ≤ lesser × maxRatio`; values are read from the sources | **`relations`**: `[{name, greater: {file, name}, lesser: {file, name}, maxRatio?}]` | — |
| `alertRules` | every metric declared in code is covered by an alerting rule or listed as observe-only; `promtool check rules` passes (no promtool — red "not checked") | **`rulesFiles`**, **`loadYaml`**, **`minMetrics`**, **`minRules`**, `promtool` (argv), `observeOnly` `{metric: reason}`, `include`, `minReasonLength` (30) | `observeOnly` |
| `envInArtifacts` | every required variable of your validator (read from source: `{file, symbol}`) is present in every delivery artifact (`.env.example`, a compose service…) | **`validator`**, **`artifacts`**, **`loadYaml`** | — |
| `podRequirements` | `seccomp`, `runAsNonRoot`, `noPrivilegeEscalation`, `dropAll`, `resources` on every pod of rendered manifests, including hooks, Jobs, CronJobs, init containers and sidecars | **`manifests`**, **`loadYaml`**, **`minPods`**, `require` (all five) | — |

### Allowlists and reasons

- `ARCH_UPDATE=1` rewrites the allowlists of `oneDeclarationPerFile`, `specsDoNotTimeWithWallClock`,
  `sessionSettingsUnderPooler` and `handBuiltErrorsOffWire`, lowering counts to the current fact
  (`ratchetFormatter` formats the file). Migration allowlists are never rewritten: a stale entry is
  removed by hand together with its reason.
- A reason is judged by one function everywhere: shorter than `minReasonLength` once placeholder
  words and the entry's own name are removed, or identical (case, spacing, punctuation and the
  entry name ignored) for several entries — unexplained. The placeholder set is closed: `TODO`,
  `FIXME`, `TBD`, `WIP`, `XXX`, `legacy` and English phrases ("temporary", "later", "on the next
  edit of the file"…); phrases in other languages are **not** recognised, only
  caught when copied to several entries. A genuinely shared reason is marked explicitly with the
  group label `[group <name>] …` on each entry; the label lifts only the "same reason"
  verdict.
- A missing or malformed allowlist file fails the whole block with its path.

### Migration gates

`evaluateDestructiveMigrations(options)` and `evaluateBlockingMigrations(options)` read
migrations with the same `readMigrationFiles` of `drizzle-orm` your migrator uses (resolved from
`migrationsFolder` or `drizzleFrom`; loaded lazily, so a project without drizzle can still import
the package). Both drizzle-kit layouts are read: 0.45 (`meta/_journal.json` and `NNNN_name.sql`, the tag is the
journal tag) and 1.0 (one `<14-digit timestamp>_<name>/migration.sql` per migration, the tag is the folder name).
drizzle-orm 1.0 is ESM-only: where Jest refuses to `require` it (no `--experimental-vm-modules`), the
migrator runs in a child Node process instead. Fail-closed: both layouts in one directory, an entry of a 1.0 directory that is not such a folder (a
stray `.sql` file, a folder without `migration.sql` or with another name: the 1.0 migrator skips or misdates them
silently), an unreadable `migration.sql` or an empty directory is a `readFailure`. Statements are split on top-level `;` outside literals and comments; tables created
earlier in the same migration are additive; a `DO` block is named by its position (`#1`).

Options: `migrationsFolder`, `allowlist` (parsed JSON), `allowlistPath` (for messages),
`minReasonLength` (60), `drizzleFrom`. The report has one field per assertion: `readFailure`,
`migrations`, `statementCount`, `findings`, `allowed`, `unclassified` (not coverable by the
allowlist on purpose), `missing`, `stale`, `repeated`, `invalid`. An empty journal is zeros, not
a failure — your spec owns the sample thresholds:

<!-- example: examples/migrations.spec.ts -->
```ts
// src/architecture/destructive-migrations.spec.ts — the evaluation function, asserted field by field.
import { resolve } from 'node:path';
import { evaluateDestructiveMigrations } from '@hoshinotatsuya/arch-gates';
import allowlist from './allowlists/destructive-migrations.json';

describe('destructive DDL in migrations only with a reason', () => {
  const report = evaluateDestructiveMigrations({
    migrationsFolder: resolve(__dirname, '..', 'db', 'migrations'),
    allowlist,
    allowlistPath: 'src/architecture/allowlists/destructive-migrations.json',
  });

  it('migrations were read by the drizzle migrator and the sample did not degenerate', () => {
    expect(report.readFailure).toBeNull();
    // Measured on this project: keep thresholds just below the real numbers.
    expect(report.migrations.length).toBeGreaterThanOrEqual(3);
    expect(report.statementCount).toBeGreaterThanOrEqual(20);
  });

  it('every statement is classified', () => {
    expect(report.unclassified).toEqual([]);
  });

  it('every operation that needs a reason has an allowlist entry', () => {
    expect(report.missing).toEqual([]);
  });

  it('no stale, repeated or malformed entries', () => {
    expect({ stale: report.stale, repeated: report.repeated, invalid: report.invalid }).toEqual({
      stale: [],
      repeated: [],
      invalid: [],
    });
  });
});
```

Unnamed constraints are keyed by kind and target: `t.unique(a,b)`, `t.foreign_key(a)`,
`t.check(<expression without literals>)`, `t.primary_key`. To teach the classifier a new form,
add the form **and** its nearest dangerous neighbour to the classifier spec — an allowlist entry
does not cover `unclassified`.

## Plain functions (root entry)

Everything a factory does is available without jest, e.g. for scripts and CI reports:

| Export | Purpose |
|---|---|
| `evaluateOneDeclarationPerFile(config, allowlist, include?, minReasonLength = 30)`, `evaluateWallClockInSpecs`, `evaluateSessionSettings` | `GateResult` (`sampleSize`, `violations`, `stale`, `unexplained`) plus `actual` counts |
| `evaluateHandBuiltErrors(config, allowlist, {include?, tsconfig?, minReasonLength?})` | as above, per site |
| `evaluateTypeCheckSuppressions(config, tsconfigs, exclude?, {allowUnchecked?, minReasonLength?})` | violations, uncovered sources, per-tsconfig sample |
| `evaluateTestsRunInGroups(config, options)` | `GateResult` plus `grouped` and `jestCli` (`'project'` — options read from your jest-cli, `'snapshot'` — built-in jest 30.5 table) |
| `readNodeVersionFloor(config, options)` | `NodeVersionFloorReport`: pins by artifact kind and `violations` by kind |
| `evaluateEmptyDirectories`, `evaluateOrphanSnapshots`, `evaluateForbiddenScripts`, `evaluateConstantRelations`, `evaluateAlertRules`, `evaluateEnvInArtifacts`, `evaluatePodRequirements` | the reports behind the factories of the same name |
| `evaluateDestructiveMigrations`, `evaluateBlockingMigrations`, `readJournaledMigrations` | migration gates (above) |
| `listSourceFiles`, `listSqlSourceFiles`, `listRepositoryFiles`, `listDockerContextFiles`, `isInsideGitWorkTree`, `isSpecFile`, `isProductionFile` | the samples the rules use (`.ts`, `.tsx`, `.mts`, `.cts`, declaration files excluded; Docker context per `.dockerignore` with moby semantics) |
| `findWallClockIntervals(parsedSource)` | clock readings of one parsed file |
| `satisfiesNodeRange`, `minimumNodeVersion`, `nodePinFileKindOf` | Node range helpers (range parser from `@hoshinotatsuya/node-guard`) |
| `isUpdateRequested(env?)`, `lowerRatchet`, `lowerReasonedAllowlist`, `lowerSiteAllowlist`, `writeRatchetFile(config, path, value)` | ratchet primitives |
| `toSarif(runs, tool?)`, `toJUnit(runs)`, `violationLocation(violation)` | reports for code scanning and CI test views |
| `changedFiles(root, base)`, `onlyChanged(runs, files)` | "only what this branch touched" mode for hooks |
| `GATE_CONTROLS`, `checkGateControl(control, judge)`, `gateControlVerdict(name, judge)` | self-check fixtures for your own rules |
| `typescriptEngine()` | `{module, version}` of the compiler used for parsing |
| `REVIEWED_MIGRATION_OPERATIONS`, `BLOCKING_MIGRATION_OPERATIONS`, `DESTRUCTIVE_MIGRATION_DEFAULTS` | frozen dictionaries |

<!-- example: examples/report.ts -->
```ts
// scripts/arch-report.ts — the same evaluations without jest, as SARIF for code scanning.
import { writeFileSync } from 'node:fs';
import {
  changedFiles,
  evaluateOneDeclarationPerFile,
  evaluateWallClockInSpecs,
  type GateRun,
  onlyChanged,
  toSarif,
} from '@hoshinotatsuya/arch-gates';
import { ARCH } from './arch.config';

const runs: GateRun[] = [
  { rule: 'oneDeclarationPerFile', violations: evaluateOneDeclarationPerFile(ARCH, {}).violations },
  { rule: 'specsDoNotTimeWithWallClock', violations: evaluateWallClockInSpecs(ARCH, {}).violations },
];

// Pre-commit mode: report only what the branch touched relative to origin/main.
const touched = onlyChanged(runs, changedFiles(ARCH.root, 'origin/main'));
writeFileSync('arch-gates.sarif', JSON.stringify(toSarif(touched), null, 2));
```

`@hoshinotatsuya/arch-gates/internals` exposes the parsers (SQL, shell, Dockerfile, AST) and their
dictionaries **without a stability promise**; `dist/*` outside the `exports` map is not importable.

## TypeScript engine

Parsing uses your project's `typescript` when it has the JS API (`createSourceFile`,
`createProgram`: 5.9, 6.x). TypeScript 7 has no JS API in its main entry, so the dependency
`@typescript/typescript6` (≈24 MB) is used instead; findings are identical for every engine (a
spec compares them on the whole package and on control projects). `typescriptEngine()` tells
which one is in use. Rules without parsing (migrations, Node floor, empty directories, snapshots,
pods) work without a compiler.

## Guarantees and limits

- Rules read sources, not runtime behaviour. A SQL command assembled from single-word literals
  (`['SET', name].join(' ')`) is invisible to `sessionSettingsUnderPooler`; lowercase prose that
  matches command syntax (`'reset password'`) is reported.
- Wall-clock detection does not resolve shadowed names (errs on the side of an extra finding);
  `PerformanceObserver` entries are not followed.
- `testsRunInGroups` does not see commands executed by wrappers that build them from arguments
  (`xargs`, `find -exec`, `make`); a directory as a positional argument (`jest src/x`) counts as a
  targeted run.
- `nodeVersionFloor` does not treat Debian `node-<module>` packages as Node; on TypeScript 7
  sources are parsed by a 6.x compiler (no 7.x-only syntax exists in 7.0).
- `alertRules` was verified against a promtool stand-in with the same contract, `podRequirements`
  against rendered fixtures, Windows command lines against a cmd.exe/MSVCRT model — not on the real
  systems.
- The capacity measurement below: AST rules are linear (25 000 files under a second);
  `handBuiltErrorsOffWire` builds a type-checked program and costs ≈0.9 GB and 3–4 s on a 1.8k-file
  NestJS service — keep it in its own spec.
- **Violation texts and jest test titles are in English.** File paths and line numbers lead each
  violation, so they are machine-readable (`violationLocation`).

## Failure behaviour

Fail-closed everywhere: an unreadable allowlist, tsconfig, manifest or migration journal, an
unparsed shell script or SQL statement, a missing source root, a YAML loader that throws (even with
a value that has no prototype or a throwing `toString`) — each becomes a violation or a failed
`it` with the reason, never a silent pass and never a stack trace instead of a violation.

## Compatibility

- Node.js ≥ 24 (`engines`), CommonJS package usable from ESM.
- TypeScript 5.9, 6.0 and 7.0 (CJS and ESM consumers, `skipLibCheck: false`) — verified by the
  consumer matrix on the packed tarball.
- jest 29+ for `/rules` (verified with 30.5.2); drizzle-kit migration directories of 0.45 (`meta/_journal.json`)
  and 1.0 (`<timestamp>_<name>/migration.sql`, verified with a directory written by drizzle-kit 1.0.0-rc.6 and
  read by drizzle-orm 1.0.0-rc.6).
- Postgres syntax for the SQL rules (statements valid in Postgres 15+).

## Capacity

`pnpm build && node bench/capacity.cjs [project root …]`, Node 24 on a laptop:

| project | files | `oneDeclarationPerFile` | `specsDoNotTimeWithWallClock` | `typeCheckNotSuppressed` | `handBuiltErrorsOffWire` |
|---|---|---|---|---|---|
| synthetic | 1 250 | 0.07 s | 0.02 s | 0.04 s | 0.32 s, 245 MB |
| synthetic | 25 000 | 0.72 s | 0.25 s | 0.58 s | 1.97 s, 825 MB |
| NestJS + drizzle service | 1 797 | 0.33 s | 0.44 s | 0.10 s | 3.63 s, 864 MB |

## Testing and development

```sh
pnpm install
pnpm run typecheck        # tsc, examples/*.ts against the real API, README quotes equal examples
pnpm run lint             # biome
pnpm test                 # build + all specs through jest-groups: groups of ≤300 tests, ≤2 workers
pnpm run test:consumers   # packed tarball in throwaway CJS/ESM projects with TypeScript 5.9/6.0/7.0
```

Needs Node 24+, pnpm (version from `packageManager`) and `git`; the consumer matrix needs network
access to install TypeScript versions. No Docker or databases are required.

## Security

Report vulnerabilities privately, as described in [SECURITY.md](./SECURITY.md); please do not open a public issue for one.

## License

[MIT](LICENSE) © 2026 Hoshino Tatsuya
