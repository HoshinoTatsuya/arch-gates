# Changelog

All notable changes to this package are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow semantic versioning
with the pre-1.0 rule that a minor version may break the API (each such version has a
**Migration** section).

## [0.14.1] — 2026-12-14

### Documentation
- `SECURITY.md`: how to report a vulnerability privately (a GitHub private security advisory), what to
  expect and which versions get fixes; both READMEs link it.

## [0.14.0] — 2026-11-29

### Changed
- Dependency `@hoshinotatsuya/node-guard` ^0.5.0 (English messages): Node version floor texts that come from node-guard are English too.

### Added
- The migration gates (`evaluateDestructiveMigrations`, `evaluateBlockingMigrations`, `rules.destructiveMigrations`,
  `rules.blockingMigrations`) and `readJournaledMigrations` read the **drizzle-kit 1.0 layout** too: one
  `<14-digit timestamp>_<name>/migration.sql` folder per migration, the tag is the folder name (what the 1.0
  migrator records as applied), `when` is the folder timestamp (UTC). Verified against a directory written by
  `drizzle-kit generate` 1.0.0-rc.6 and read by drizzle-orm 1.0.0-rc.6 (committed as
  `src/migrations/fixtures/drizzle-kit-1.0.0-rc.6`). The 0.45 layout (`meta/_journal.json`) is read as before.
- Fail-closed layout checks, each a `readFailure` of the gate: both layouts in one directory; an entry of a 1.0
  directory that is not a `<timestamp>_<name>` folder with a readable `migration.sql` (a stray `.sql` file, a
  folder without `migration.sql` or a leftover `meta/`, which the 1.0 migrator skips silently; a folder with
  another name, which it applies with a meaningless date); an empty directory; a path that is not a readable
  directory. The migrator's answer is checked against the folders on disk by name, position by position.
  `.DS_Store` is not judged.

### Changed
- When Jest refuses to `require` the project's drizzle-orm (`ERR_REQUIRE_ESM`: drizzle-orm 1.0 is ESM-only, and
  Jest's module registry needs `--experimental-vm-modules` for it), `readMigrationFiles` runs in a child Node
  process (`process.execPath`), where Node 24 loads it natively. Otherwise it runs in the test process as before.
  drizzle-orm is still resolved from `migrationsFolder` or `drizzleFrom`.
- A migrations directory without `meta/_journal.json` is now read as the 1.0 layout; a 0.45 directory whose
  journal is missing fails with the entries it cannot place instead of `ENOENT … _journal.json`.

## [0.13.0] — 2026-11-29

### Added
- `rules.noForbiddenScripts(config, options)` and `evaluateForbiddenScripts(config, options)`: keep a
  repository in one human language except declared translations. No character of the forbidden
  Unicode `scripts` (e.g. `['Cyrillic']`) in any repository text file (tracked plus untracked and
  not ignored) outside `allowFiles` (e.g. `['README.ru.md']`) and `excludeDirs`; one violation per
  line as `path:line:column — <Script> text: <excerpt>`; binary files are skipped and counted.
  Fails closed: outside a git work tree, on an empty or invalid `scripts` list, and on an
  allowance for a file that is not in the repository. Enabled on this package itself.

### Changed
- **Breaking for anyone matching message text:** all violation messages, error texts, log lines,
  report texts (JUnit `name="no violations"`), jest test titles registered by the rule factories,
  code comments and test names are now in English.
- **Breaking (parsed markers):** the shared-reason group label is now `[group <name>] …` (was a
  Russian-language label), and the closed set of placeholder phrases in allowlist reasons is
  English (`temporary`, `for now`, `later`, `will split`, `on the next edit of the file`, `in the
  next iteration`, `historically`…) instead of Russian phrases; `TODO`, `FIXME`, `TBD`, `WIP`,
  `XXX`, `legacy` stay. The default placeholder reason of a numeric allowlist entry of the
  previous format is `<no reason: previous format>`.

### Migration
- Rename the Russian-language group labels in allowlist reasons to `[group <name>]`.
- Update any assertion or tooling that matches message texts or test titles of this package.

## [0.12.3] — 2026-11-21

### Changed
- First public release as `@hoshinotatsuya/arch-gates`, MIT; documentation in English and
  Russian; no functional changes.
- Runtime dependency on the Node range parser raised to `^0.4.1` (the functions used,
  `satisfiesNodeRange` and `normalizeNodeRange`, did not change); the grouped test runner
  (development only) raised to `^0.7.2`.
- The default SARIF tool name of `toSarif` is the new package name.
- CI moved to GitHub Actions; README examples live in `examples/` and are type-checked.

## [0.12.2]

### Fixed
- A failure text no longer throws on a thrown value without a prototype, with a throwing
  `toString`/`Symbol.toPrimitive`, or on an error with a throwing `message` getter (YAML loaders,
  drizzle migrator, gate controls, TypeScript loading). The gate reports the violation instead of
  crashing with a stack trace.

## [0.12.1]

### Fixed
- Windows: the ratchet formatter wrapper (`biome.cmd`/`prettier.cmd`) is started through
  `cmd.exe /d /s /c` with a command line escaped by the package, not `shell: true` (Node 24
  DEP0190). Paths with `%`, `!`, `^`, `&`, spaces and quotes reach the formatter literally.

## [0.12.0]

### Added
- TypeScript 7 support: parsing uses the project's compiler when it has the JS API (5.9, 6.x),
  otherwise the dependency `@typescript/typescript6`; `typescriptEngine()` reports which.
- jest 30.5 options in the built-in jest CLI table (`collectTests`, `workerGracefulExitTimeout`).

### Migration
| What | Before | After |
|---|---|---|
| peer `typescript` | `>=5.9` | `>=5.9 <8` |
| `parseSourceFile` (`/internals`) | `ts.SourceFile` | `ParsedSource` (`{fileName, text}`) |
| functions that took `ts.SourceFile` (`findWallClockIntervals`, `listTopLevelDeclarations`, …) | any `ts.SourceFile` | a `ParsedSource` from the same engine |
| `createProgram` / `parseTsconfig` | `ts.Program` / `ts.ParsedCommandLine` | `TypeProgram` / `ParsedTsconfig` |

## [0.11.0]

### Changed
- `sessionSettingsUnderPooler` judges the whole class of session state that outlives a
  transaction (`SET`/`RESET`, `set_config` without proven `is_local = true`, temp objects without
  `ON COMMIT DROP`, `WITH HOLD`, `PREPARE`, `LISTEN`, session advisory locks, `DISCARD`, `LOAD`,
  `dblink_connect`), in TypeScript literals, templates and concatenation and in `.sql` files
  under source roots. Text that cannot be resolved where the command is decided is
  "not parsed".

### Migration
- New findings: switch to `SET LOCAL`, `set_config(…, true)`, `ON COMMIT DROP`,
  `pg_advisory_xact_lock`; code on a dedicated connection bypassing the pooler gets an allowlist
  entry with a reason. `findSessionSettings` (`/internals`) returns `{ line, form, text }`.

## [0.10.2]

### Changed
- One reason judge for every allowlist: the same reason on several entries and placeholder-only
  reasons are unexplained; a genuinely shared reason is marked with a group label (a Russian-language
  label until 0.13.0, `[group <name>] …` since 0.13.0).

### Migration
- Rewrite copied reasons per entry, or mark a real shared reason with a group label.

## [0.10.1]

### Changed
- Node range parser dependency `0.3.1`; package's own allowlist reasons rewritten.

## [0.10.0]

### Added
- Rules `blockingMigrations`, `sessionSettingsUnderPooler`, `orphanSnapshots`,
  `constantRelations`, `alertRules`, `envInArtifacts`, `podRequirements`; self-check
  (`GATE_CONTROLS`, `checkGateControl`); reports `toSarif`, `toJUnit`, `violationLocation`;
  `changedFiles`/`onlyChanged`; `ArchConfig.selection: 'git'`.
- `testsRunInGroups` parses shell into a tree (`parseShell`, `findProgramCalls`) and reads jest
  options from the project's jest-cli.

### Migration
| Where | What turns red | Fix |
|---|---|---|
| `oneDeclarationPerFile` with `{file: number}` | every numeric entry is unexplained | pass `legacyBaseline` or rewrite as `{count, reason}` (≥ 30 chars) |
| reasons shorter than 30 chars | unexplained | write the reason or set `minReasonLength` |
| `destructiveMigrations` | `CREATE UNIQUE INDEX` on an existing table | add an entry |
| `testsRunInGroups` | full runs previously counted as targeted (`-t`, `--bail 1`, `sh -c 'jest'`, …), unknown jest options, programs behind substitutions | run through `jest-groups`, narrow by path or `allowFullRun` |
| `typeCheckNotSuppressed` | sources outside every tsconfig | add the tsconfig or `allowUnchecked` |
| `/internals` | `splitShellCommands` and shell dictionaries removed | `parseShell`, `findProgramCalls` |

## [0.9.2]
- Internal split of the Node pin readers; no behaviour change.

## [0.9.1]
- The package runs its own architecture gates; the `typeCheckNotSuppressed` title no longer
  contains the directives it forbids.

## [0.9.0]

### Changed
- `exports` map: root, `/rules`, `/internals`; parsers and their dictionaries moved to
  `/internals`. Exported dictionaries and the `rules` object are deeply frozen.

### Migration
- Import parsers from `@hoshinotatsuya/arch-gates/internals`; `NodeVersionFloorReport.readers`
  was removed.

## [0.8.0]
- Node floor reads GitHub Actions, mise, `volta.node`, Kubernetes manifests and Helm charts;
  `requiredPinKinds`; no `.dockerignore` reads everything git tracks.

## [0.7.2]
- `testsRunInGroups`: redirections and background `&` no longer turn a full run into a targeted
  one; `jest .`, `jest '*'` and `jest $F` are full runs.

## [0.7.0]

### Changed
- Unnamed constraint keys in migration gates include their columns (`t.unique(a)`); migration
  tags are checked against journal positions; `rules.destructiveMigrations` factory.
- `testsRunInGroups`: `maxWorkers` inside `projects` is ignored (as jest does); non-running jest
  flags; malformed JSON is a violation.

### Migration
- Re-key unnamed UNIQUE/FOREIGN KEY/CHECK/EXCLUDE entries (`t.unique` → `t.unique(a)`).

## [0.6.0]
- `evaluateDestructiveMigrations`; partial Node ranges (`>=24`, `24.x`) are parsed.

## [0.5.0]
- Correctness for any consumer: workspaces, Kubernetes, prettier ratchets, Windows formatter
  wrappers, `.tsx`/`.mts`/`.cts`, Docker context per moby pattern semantics, more wall-clock forms,
  `respectExcludeDirs` for empty directories.

## [0.4.1]
- Node range parser `0.1.1`.

## [0.4.0]

### Changed
- `rules.nodeVersionFloor` uses the full `readNodeVersionFloor` (lockfile `@types/node`
  included); quoted `#` and `|` no longer split shell commands; jest `maxWorkers` read from the AST.

### Migration
- New signature `rules.nodeVersionFloor(ARCH, { minPins, loadYaml, floor?, … })`;
  `evaluateNodeVersionFloor` and `findNodePins` were removed.

## [0.3.1]
- `satisfiesNodeRange` re-exported from the Node range parser package instead of a copy.

## [0.2.x]
- `handBuiltErrorsOffWire`, `nodeVersionFloor`, `testsRunInGroups`; flags with array values and
  `--config` handled.

## [0.1.0]
- `oneDeclarationPerFile`, `specsDoNotTimeWithWallClock`, `noEmptyDirectories`,
  `typeCheckNotSuppressed`.
