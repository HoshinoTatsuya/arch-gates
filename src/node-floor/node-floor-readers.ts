import { ciReaders } from './ci-readers';
import { commonReaders } from './common-readers';
import { dockerfileReaders } from './dockerfile-readers';
import { manifestReaders } from './manifest-readers';
import type { Reading } from './types/reading.type';
import { versionFileReaders } from './version-file-readers';

/**
 * Parsing of Node pins (`walkYaml` takes into account the images that CI builds from the
 * repository's Dockerfile).
 *
 * Node not below the floor EVERYWHERE the version is pinned:
 * Dockerfiles (the nodesource repository line, stage images and everything with which a stage
 * can substitute Node), compose files, the GitLab CI configuration (with its
 * `include`), version files (`.nvmrc`, `.node-version`, `.tool-versions`),
 * `engines.node` and `@types/node` of each package.json, `engineStrict` of each
 * pnpm workspace.
 *
 * The gate READS the artifacts themselves rather than repeating a list of versions. Files are found by
 * KIND (`nodePinFileKindOf`), not by name: the first version of the gate
 * read two files by name and missed a second Dockerfile, a compose file and
 * `.node-version` (review). The list is the files of the
 * repository (git: in the index and not ignored); each of them must lie
 * in the docker build context, because the specs also run inside the CI image, where
 * there is no git and the list is the context. A file outside the context is a violation here,
 * not silence there.
 *
 * Parsing rules — "could not determine" is a REFUSAL, not a skip:
 *  - Dockerfile: for EACH stage the Node source must be determined — its own
 *    nodesource line, a `node:N` image, or the same along the chain of stage aliases.
 *    A stage on `ubuntu:22.04` without a nodesource line would get Node 12 from
 *    Ubuntu, and that is a violation. A major that is not a number (`node_${ARG}.x`, `setup_lts.x`,
 *    `FROM ${IMAGE}`) is a violation. A stage that SUBSTITUTES Node bypassing its
 *    source is a violation, not "judged by the ancestor" (review: `COPY
 *    --from=node:20 … /usr/bin/node` and `n 20` in the runtime stage passed
 *    green): `COPY/ADD --from` and `RUN --mount from=` of an external image
 *    are judged as a stage of that image, a path to a node binary in an instruction, `ENV
 *    PATH`, version managers (n, nvm, fnm, volta, nodenv, asdf, mise),
 *    npm packages `node`/`n`, nodejs.org archives, the distribution `nodejs` package without
 *    nodesource or with a pinned version;
 *  - GitLab CI: each `image`/`services` and each script line with
 *    `node:<tag>` or a nodesource line; the same Node substitution forms as in a
 *    Dockerfile; `include` — a local one is read (and must lie in the build
 *    context), any other is a violation: the gate cannot read its content;
 *    a job that itself runs node/npm/npx/pnpm/yarn/corepack
 *    (`listShellCommandNames`) must have a determinable Node — a
 *    `node:N` image (its own, from `extends` or `default`) or its own nodesource line;
 *  - compose: each `image` and each line with `node:<tag>`;
 *  - engines.node — the lower bound of the range is computed (`minimumNodeVersion`),
 *    not tried on a list of versions; a package.json without engines.node is a
 *    violation;
 *  - `@types/node` — only the floor major: types newer than the floor admit an API that
 *    does not exist on the floor (review: with `@types/node` 25 tsc accepted
 *    `http.setGlobalProxyFromEnv()`, which appeared in Node 25.4, while on 24.11 it is
 *    `undefined`). Both the range in the manifest and EACH version of
 *    `@types/node` in the lock file next to it — what the type checker sees — are checked;
 *  - each pnpm-workspace.yaml has `engineStrict: true`. Without it engines are
 *    only a warning: measurement of 27.09.2026 (pnpm 10.33.3, a throwaway
 *    project with engines `>=99.0.0`) — `pnpm install` and `pnpm run` with code 0;
 *    with the line — ERR_PNPM_UNSUPPORTED_ENGINE, code 1. Since pnpm 12 (merge with
 *    main, FB-1766) the line judges only dependencies, and the refusal on a Node below the
 *    project's own engines comes from `devEngines.runtime` of the manifest
 *    (`devEnginesRuntimeProblems`: a node entry, `onFail: "error"`, the version as
 *    the engines.node string).
 *
 * What the gate does not see and what covers it. Running `node` bypassing pnpm (the image CMD,
 * `node dist/src/migrate` in compose, pm2) is not checked by engineStrict, and there are more ways
 * to substitute Node in an image than listed above. There the process itself
 * refuses: entry points that are run by `node` check engines.node with their first import
 * (`assertSupportedNode` from `@hoshinotatsuya/node-guard` and a project
 * gate that every entry point calls it). Arbitrary scripts
 * (`scripts/*.sh`), `.vscode`, `.idea` and the pm2 config are not read by the gate: there is no
 * Node version in them now, and the application process under any of them refuses by itself.
 * Inside the CI image a pin file that is not in the build context is not
 * visible at all — it is caught by the local run (the "in the context" rule).
 *
 * `floor` is the floor major, `read` reads a repository file by a relative
 * path (the caller has its own root). A read failure is an exception: the caller
 * turns it into a violation line.
 */
export function nodeFloorReaders(floor: number, read: (path: string) => string) {
  const common = commonReaders();
  const dockerfile = dockerfileReaders(floor, { ...common });
  const ci = ciReaders({ ...common, ...dockerfile });
  const manifests = manifestReaders(floor, read, { ...common });
  const versionFiles = versionFileReaders(read, { ...common });
  const { describeError } = { ...common, ...dockerfile, ...ci, ...manifests, ...versionFiles };
  /** A pnpm workspace without `engineStrict: true` — engines in it are only a warning. */
  const engineStrictViolations = (
    workspaces: { path: string; text: string }[],
    load: (text: string) => unknown,
  ): string[] =>
    workspaces.flatMap(({ path, text }) => {
      try {
        const settings = load(text) as { engineStrict?: unknown } | null;
        return settings?.engineStrict === true
          ? []
          : [`${path}: engineStrict is not true (${JSON.stringify(settings?.engineStrict)})`];
      } catch (error) {
        return [`${path}: ${describeError(error)}`];
      }
    });

  /**
   * A trace of Node in a Dockerfile without Node. The word boundary takes `-` into account: a compound
   * name where `node` is part of another word (`lib-node-compat`, Prometheus `node-exporter`,
   * Kubernetes `node-problem-detector` — a "node" as in machine, not Node.js) is not
   * a trace. The `\b` of the previous version treated `-` as a boundary and went red on every
   * monitoring image. Compound names that ARE Node are named explicitly: the
   * distribution packages `nodejs-*` (Alpine `nodejs-current`), `node-gyp`, tool
   * names `npm-*`, `pnpm-*` (including `pnpm-lock.yaml`), `yarn-*`,
   * `corepack-*`. Debian packages `node-<module>` (`node-semver`) are not seen: they
   * cannot be told from `node-exporter` by name.
   */
  const NODE_TRACE =
    /(?<![\w-])(?:(?:node(?:js)?|nodesource|npm|npx|pnpm|pnpx|yarn|corepack)(?![\w-])|nodejs-[\w-]+|node-gyp(?![\w-])|(?:npm|pnpm|yarn|corepack)-[\w-]+)/gi;

  const violationsOf = (reading: Reading): string[] => [
    ...reading.problems,
    ...reading.pins
      .filter((pin) => pin.major < floor)
      .map((pin) => `${pin.at}: Node ${pin.major} < ${floor}`),
  ];

  return {
    ...common,
    ...dockerfile,
    ...ci,
    ...manifests,
    ...versionFiles,
    engineStrictViolations,
    NODE_TRACE,
    violationsOf,
  };
}

/** The set of parsing functions with the given floor and reader. */
export type NodeFloorReaders = ReturnType<typeof nodeFloorReaders>;
