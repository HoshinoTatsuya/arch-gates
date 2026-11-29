import { posix } from 'node:path';
import { satisfiesNodeRange } from '@hoshinotatsuya/node-guard';
import type { commonReaders } from './common-readers';
import { expandPartialRange } from './expand-partial-range';
import { minimumNodeVersion } from './minimum-node-version';
import type { Pin } from './types/pin.type';
import type { Reading } from './types/reading.type';

/** Parsing of Node pins: package manifests and lock files. Part of `nodeFloorReaders`. */
export function manifestReaders(
  floor: number,
  read: (path: string) => string,
  { describeError }: Pick<ReturnType<typeof commonReaders>, 'describeError'>,
) {
  /** Major of the lower bound of `engines.node`; no field or an empty range is a refusal. */
  const enginesMajor = (manifestText: string, path: string): number => {
    const range = (JSON.parse(manifestText) as { engines?: { node?: unknown } }).engines?.node;
    if (typeof range !== 'string') {
      throw new Error(`${path}: engines.node is not set`);
    }
    const minimum = minimumNodeVersion(range);
    if (minimum === undefined) {
      throw new Error(`${path}: engines.node "${range}" admits no version`);
    }

    return Number(minimum.split('.')[0]);
  };

  /** Comparison of `X.Y.Z` versions. */
  const compareVersions = (a: string, b: string): number => {
    const [a0 = 0, a1 = 0, a2 = 0] = a.split('.').map(Number);
    const [b0 = 0, b1 = 0, b2 = 0] = b.split('.').map(Number);
    return a0 - b0 || a1 - b1 || a2 - b2;
  };

  /**
   * The types describe the Node that engines.node admits AT THE LOWEST. The minor of
   * `@types/node` follows the Node minor (an API with `@since v24.14.0` appears in
   * types 24.14+), so the types version must be of the floor major and not newer than
   * `major.minor` of the engines lower bound — otherwise the type checker accepts an API that
   * does not exist on an admitted Node. Review measurement: with types 25.9.1 tsc
   * accepted `http.setGlobalProxyFromEnv()`, on Node 24.11.0 it is `undefined`;
   * types 24.19.0 have it too (`@since v24.14.0`) — so "major 24" is not enough.
   * `enginesMinimum` is the `X.Y.Z` version (minimumNodeVersion).
   */
  const typesNodeProblem = (written: string, enginesMinimum: string, at: string): string | null => {
    // `~24.0.0`, `24.0.x` by semver semantics, not "outside the syntax" (0.5.0).
    const range = expandPartialRange(written);
    const [floorMajor = 0, floorMinor = 0] = enginesMinimum.split('.').map(Number);
    const ceiling = `${floorMajor}.${floorMinor + 1}.0`;
    try {
      const minimum = minimumNodeVersion(range);
      if (minimum === undefined) {
        return `${at}: @types/node "${written}" admits no version`;
      }
      // Each set of the range is a segment: if it reaches `ceiling` and above,
      // it contains either that version or its own lower bound (one of the bounds of the entry
      // or the version right after it).
      const bounds = [...range.matchAll(/(\d+)\.(\d+)\.(\d+)/g)].flatMap((match) => [
        `${match[1]}.${match[2]}.${match[3]}`,
        `${match[1]}.${match[2]}.${Number(match[3]) + 1}`,
      ]);
      const above = [ceiling, ...bounds].find(
        (version) => compareVersions(version, ceiling) >= 0 && satisfiesNodeRange(version, range),
      );
      if (Number(minimum.split('.')[0]) !== floor || above !== undefined) {
        return `${at}: @types/node "${written}" admits ${above ?? minimum} — the types must be Node ${floorMajor}.${floorMinor} (the lower bound of engines.node, floor major ${floor}): with newer ones the type checker accepts an API that does not exist on an admitted Node`;
      }
      return null;
    } catch (error) {
      return `${at}: @types/node "${written}": ${describeError(error)}`;
    }
  };

  const DEPENDENCY_FIELDS = [
    'dependencies',
    'devDependencies',
    'peerDependencies',
    'optionalDependencies',
  ] as const;

  /** Versions of `@types/node` in the pnpm lock file (packages and snapshots). */
  const lockedTypesNode = (lockfile: string): string[] => [
    ...new Set(
      [...lockfile.matchAll(/^ {2}'?@types\/node@(\d+\.\d+\.\d+)[^\n:]*'?:/gm)].map(
        (match) => match[1] ?? '',
      ),
    ),
  ];

  /**
   * `devEngines.runtime` of the manifest is pnpm's refusal on a Node below the project's own
   * `engines.node` (merge with main, FB-1766: pnpm 12.4.1). `engineStrict` in pnpm
   * 12 judges only dependencies: measurement of 29.09.2026 on pnpm 12.4.1, Node 22.17 —
   * `pnpm install --frozen-lockfile` and `pnpm run` in this repository with
   * `engineStrict: true` and `engines.node >=24.0.0` exit with code 0; with
   * `devEngines.runtime` (`onFail: "error"`) — `ERR_PNPM_BAD_RUNTIME_VERSION`,
   * code 1. On pnpm 10.33.3 the same refusal came from `engineStrict` itself.
   *
   * The version is checked by READING `engines.node` of the same manifest, not by repeating a number:
   * the entry must equal it as a string. `onFail` must be `error`: `warn` and
   * `ignore` are a warning or silence, `download` would make pnpm download Node itself.
   */
  const devEnginesRuntimeProblems = (manifest: Record<string, unknown>, path: string): string[] => {
    const devEngines = manifest.devEngines as { runtime?: unknown } | undefined;
    const runtime = devEngines?.runtime;
    const entries = (Array.isArray(runtime) ? runtime : [runtime]).filter(
      (entry): entry is Record<string, unknown> =>
        entry !== null && typeof entry === 'object' && (entry as { name?: unknown }).name === 'node',
    );
    const engines = (manifest.engines as { node?: unknown } | undefined)?.node;
    if (entries.length !== 1) {
      return [
        `${path}: devEngines.runtime with name "node" — ${entries.length} (exactly one is needed): without it pnpm 12 does not refuse on a Node below engines.node`,
      ];
    }
    const [entry] = entries;
    const problems: string[] = [];
    if (entry?.onFail !== 'error') {
      problems.push(
        `${path}: devEngines.runtime.onFail ${JSON.stringify(entry?.onFail)} — "error" is needed (otherwise it is not a refusal)`,
      );
    }
    if (typeof engines !== 'string' || entry?.version !== engines) {
      problems.push(
        `${path}: devEngines.runtime.version ${JSON.stringify(entry?.version)} differs from engines.node ${JSON.stringify(engines)}`,
      );
    }
    return problems;
  };

  /**
   * The nearest `pnpm-lock.yaml` from `files` in the manifest's directory or above, up to
   * the root. `files` is a set: a search over an array for each manifest gave
   * O(manifests × files), on a monorepo with 100 thousand files — hundreds of
   * millions of comparisons.
   */
  const lockfileOf = (
    manifest: string,
    files: ReadonlySet<string> | readonly string[],
  ): string | undefined => {
    const known = files instanceof Set ? files : new Set(files as readonly string[]);
    for (let dir = posix.dirname(manifest); ; dir = posix.dirname(dir)) {
      const candidate = dir === '.' ? 'pnpm-lock.yaml' : `${dir}/pnpm-lock.yaml`;
      if (known.has(candidate)) {
        return candidate;
      }
      if (dir === '.' || dir === '/' || dir === '') {
        return undefined;
      }
    }
  };

  const readManifests = (
    paths: string[],
    contextFiles: string[],
  ): Reading & { typesDeclared: number; typesLocked: number } => {
    const pins: Pin[] = [];
    const problems: string[] = [];
    let typesDeclared = 0;
    let typesLocked = 0;
    const contextSet = new Set(contextFiles);
    for (const path of paths) {
      try {
        const text = read(path);
        const major = enginesMajor(text, path);
        pins.push({ at: `${path}: engines.node`, major });
        const manifest = JSON.parse(text) as Record<string, Record<string, unknown> | undefined>;
        // Volta installs Node from package.json › volta.node — this is a pin too.
        const volta = manifest.volta?.node;
        if (volta !== undefined) {
          const voltaMajor = /^v?(\d+)/.exec(String(volta))?.[1];
          if (voltaMajor === undefined) {
            problems.push(`${path}: volta.node "${String(volta)}" — the version cannot be determined`);
          } else {
            pins.push({ at: `${path}: volta.node`, major: Number(voltaMajor) });
          }
        }
        const enginesMinimum = minimumNodeVersion(String(manifest.engines?.node)) ?? `${major}.0.0`;
        problems.push(...devEnginesRuntimeProblems(manifest, path));
        const ranges = DEPENDENCY_FIELDS.map((field) => manifest[field]?.['@types/node']).filter(
          (range) => range !== undefined,
        );
        if (ranges.length === 0) {
          continue;
        }
        typesDeclared += 1;
        for (const range of ranges) {
          const problem =
            typeof range === 'string'
              ? typesNodeProblem(range, enginesMinimum, path)
              : `${path}: @types/node is not a string`;
          if (problem !== null) {
            problems.push(problem);
          }
        }
        // What the type checker sees is the installed versions, including
        // transitive ones: with pnpm they are all in the manifest's lock file. A workspace
        // package has one lock file — at the workspace root, above the manifest:
        // the nearest one is searched up the tree to the repository root.
        const lockPath = lockfileOf(path, contextSet);
        if (lockPath === undefined) {
          problems.push(
            `${path}: no pnpm-lock.yaml next to it or above in the build context — the installed @types/node cannot be checked`,
          );
          continue;
        }
        const locked = lockedTypesNode(read(lockPath));
        if (locked.length === 0) {
          problems.push(`${lockPath}: @types/node not found — the installed version cannot be determined`);
        }
        typesLocked += locked.length;
        const [floorMajor = 0, floorMinor = 0] = enginesMinimum.split('.').map(Number);
        for (const version of locked) {
          pins.push({
            at: `${lockPath}: @types/node@${version}`,
            major: Number(version.split('.')[0]),
          });
          if (compareVersions(version, `${floorMajor}.${floorMinor + 1}.0`) >= 0) {
            problems.push(
              `${lockPath}: @types/node@${version} is newer than the lower bound of engines.node of ${path} (${enginesMinimum})`,
            );
          }
        }
      } catch (error) {
        problems.push(describeError(error));
      }
    }

    return { pins, problems, typesDeclared, typesLocked };
  };

  return {
    enginesMajor,
    compareVersions,
    typesNodeProblem,
    DEPENDENCY_FIELDS,
    lockedTypesNode,
    devEnginesRuntimeProblems,
    lockfileOf,
    readManifests,
  };
}
