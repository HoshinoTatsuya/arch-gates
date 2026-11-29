import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { isInsideGitWorkTree } from '../files/is-inside-git-work-tree';
import { listDockerContextFiles } from '../files/list-docker-context-files';
import { listRepositoryFiles } from '../files/list-repository-files';
import { normalizeDir } from '../files/normalize-dir';
import { nodePinFileKindOf } from '../node/node-pin-file-kind-of';
import { nodeFloorReaders } from '../node-floor/node-floor-readers';
import { readCircleCi } from '../node-floor/read-circleci';
import { readDevcontainers } from '../node-floor/read-devcontainers';
import { readGithubActions, readKubernetes, readMise } from '../node-floor/read-extra-node-pins';
import { readJenkinsfiles } from '../node-floor/read-jenkinsfiles';
import { readServerlessRuntimes } from '../node-floor/read-serverless-runtimes';
import type { Reading } from '../node-floor/types/reading.type';
import type { ArchConfig } from '../types/arch-config.type';
import type { NodePinFileKind } from '../types/node-pin-file-kind.type';

/** Settings of the Node floor report. */
export interface NodeVersionFloorOptions {
  /** The floor major. 24 by default. */
  readonly floor?: number;
  /** The project's YAML parser (js-yaml `load`): the same parser as in its other gates. */
  readonly loadYaml: (text: string) => unknown;
  /**
   * Dockerfiles in which there is and must be no Node — each with a reason. For
   * them the rule is reversed: no pin, no substitution, no trace of Node, npm, pnpm,
   * yarn, corepack or nodesource in the instructions. An entry about a file that does not exist
   * is a violation.
   */
  readonly nodeFreeDockerfiles?: Readonly<Record<string, string>>;
  /**
   * Where "the files the gate can read" come from:
   *  - `docker-context` (the default) is the build context by `.dockerignore`: the specs
   *    also run inside the CI image, where there is no git, and a pin file outside the
   *    context is not visible there (an `outsideContext` violation);
   *  - `repository` is the git files, and outside a work tree the build context
   *    (tests run in a clone with git, the context is compared with git separately).
   */
  readonly contextSource?: 'docker-context' | 'repository';
  /**
   * A compose image from a variable with which CI builds an image from the repository's
   * Dockerfile (`-t "$IMAGE_NAME:…" … -f Dockerfile`) is not the refusal "the image
   * name is a variable": its Node is the Node of the stages of this Dockerfile, which
   * are judged separately. Off by default.
   */
  readonly exemptCiBuiltImages?: boolean;
  /**
   * Directories (relative to the root) whose pin files are not judged: a vendored
   * client package with its own Node policy. The exclusion is by PATH, like
   * `ArchConfig.excludeDirs`. Empty by default — everything is judged.
   */
  readonly skipDirs?: readonly string[];
  /**
   * Pin kinds that MUST exist in the repository: the loss of a whole kind
   * (the CI directory was renamed, the format changed) would otherwise look like "no
   * violations". The common `minPins` threshold does not catch the loss of one kind.
   */
  readonly requiredPinKinds?: readonly NodePinFileKind[];
}

/** The reading of one Dockerfile: pins, violations and stages. */
export type DockerfileReading = Reading & { readonly path: string; readonly stages: string[] };

/** The CI configuration: images, jobs, jobs with Node and the files read. */
export type CiReading = Reading & {
  seen: number;
  files: string[];
  jobs: string[];
  nodeJobs: string[];
};

/** The report on the Node pins of a repository — by artifact kind. */
export interface NodeVersionFloorReport {
  readonly floor: number;
  /** The files the gate can read (see `contextSource`). */
  readonly contextFiles: readonly string[];
  /** Pin files (by the kind of name). */
  readonly pinFiles: readonly string[];
  readonly pinFilesOf: (kind: NodePinFileKind) => string[];
  readonly dockerfiles: readonly DockerfileReading[];
  /** Dockerfiles where Node must exist (all except `nodeFreeDockerfiles`). */
  readonly nodeDockerfiles: readonly DockerfileReading[];
  readonly rootDockerfile: DockerfileReading | undefined;
  readonly manifests: Reading & { typesDeclared: number; typesLocked: number };
  readonly versionFiles: Reading;
  readonly ci: readonly CiReading[];
  readonly compose: readonly (Reading & { seen: number })[];
  /** Variables of the images built by CI (`exemptCiBuiltImages`). */
  readonly builtVariables: readonly string[];
  /** Violations by kind — empty lists on a correct repository. */
  readonly violations: {
    readonly dockerfiles: readonly string[];
    readonly nodeFreeDockerfiles: readonly string[];
    readonly manifests: readonly string[];
    readonly versionFiles: readonly string[];
    readonly ci: readonly string[];
    readonly compose: readonly string[];
    readonly workspaces: readonly string[];
    /** A pin file outside the build context (only `docker-context`). */
    readonly outsideContext: readonly string[];
    readonly githubActions: readonly string[];
    readonly mise: readonly string[];
    readonly kubernetes: readonly string[];
    /** Runtimes of functions without an image: serverless.yml, SAM/CloudFormation, Terraform (0.10). */
    readonly serverless: readonly string[];
    readonly circleci: readonly string[];
    readonly jenkins: readonly string[];
    readonly devcontainer: readonly string[];
    /** A required pin kind (`requiredPinKinds`) was not found. */
    readonly requiredPinKinds: readonly string[];
  };
}

/** Merging of readings of one kind. */
export const mergeReadings = (readings: readonly Reading[]): Reading => ({
  pins: readings.flatMap((reading) => reading.pins),
  problems: readings.flatMap((reading) => reading.problems),
});

/**
 * Node not below the floor in ALL pins of the repository (the parsing rules are in
 * `nodeFloorReaders`).
 * The project keeps only the root, the floor, the Dockerfiles without Node and the "the sample did not
 * degenerate" thresholds; the report returns the sample counters and the violations by kind.
 *
 * A file that does not exist (in the CI image — not let through by `.dockerignore`) and unparsed
 * YAML are a violation of their kind, not an exception: otherwise the whole suite would fail.
 */
export function readNodeVersionFloor(
  config: ArchConfig,
  options: NodeVersionFloorOptions,
): NodeVersionFloorReport {
  const floor = options.floor ?? 24;
  const read = (path: string): string => readFileSync(join(config.root, path), 'utf8');
  const readers = nodeFloorReaders(floor, read);
  const { describeError, violationsOf } = readers;
  const load = options.loadYaml;
  const nodeFree = options.nodeFreeDockerfiles ?? {};

  const inGit = isInsideGitWorkTree(config.root);
  const hasDockerignore = existsSync(join(config.root, '.dockerignore'));
  const dockerContext = (): string[] => {
    if (hasDockerignore) {
      return listDockerContextFiles(config.root, read('.dockerignore'));
    }
    // Without .dockerignore there is no image from the repository (a library, serverless):
    // everything in git is readable. Outside git and without .dockerignore there is no list at all.
    if (inGit) {
      return listRepositoryFiles(config.root);
    }
    throw new Error(
      `${config.root}: neither .dockerignore nor a git work tree — there is nowhere to take the file list from; ` +
        'set contextSource or run the gate in a clone with git',
    );
  };
  const contextFiles =
    options.contextSource === 'repository' && inGit ? listRepositoryFiles(config.root) : dockerContext();
  // In a work tree it is everything in the repository; in the CI image there is no git, and
  // the list is the context itself (there the "in the context" rule holds by construction).
  const repositoryFiles = inGit ? listRepositoryFiles(config.root) : contextFiles;
  const skipped = (path: string): boolean =>
    (options.skipDirs ?? []).map(normalizeDir).some((dir) => path === dir || path.startsWith(`${dir}/`));
  /**
   * A cluster manifest outside the convention directories (`deploy/app.yaml`) is recognised by
   * its content: `apiVersion:` and `kind:` at the start of a line. Previously such files
   * were not judged at all.
   */
  const kindOf = (path: string): NodePinFileKind | null => {
    const byName = nodePinFileKindOf(path);
    if (byName !== null || !/\.ya?ml$/.test(path) || path.includes('node_modules/')) {
      return byName;
    }
    try {
      const text = read(path);
      return /^apiVersion:\s*\S/m.test(text) && /^kind:\s*\S/m.test(text) ? 'kubernetes' : null;
    } catch {
      return null;
    }
  };
  const kinds = new Map(
    repositoryFiles.filter((path) => !skipped(path)).map((path) => [path, kindOf(path)] as const),
  );
  const pinFiles = [...kinds].filter(([, kind]) => kind !== null).map(([path]) => path);
  const pinFilesOf = (kind: NodePinFileKind): string[] => pinFiles.filter((path) => kinds.get(path) === kind);
  const contextSet = new Set(contextFiles);
  const readable = (path: string): boolean => contextSet.has(path);

  const dockerfiles: DockerfileReading[] = pinFilesOf('dockerfile').map((path) => {
    try {
      return { path, ...readers.readDockerfile(read(path), path) };
    } catch (error) {
      return { path, pins: [], problems: [`${path}: ${describeError(error)}`], stages: [] };
    }
  });
  const nodeDockerfiles = dockerfiles.filter(({ path }) => !Object.hasOwn(nodeFree, path));
  const manifests = readers.readManifests(pinFilesOf('manifest'), [...contextFiles]);
  const versionFiles = readers.readVersionFiles(pinFilesOf('version-file'));
  const ci = pinFilesOf('gitlab-ci').map((path): CiReading => {
    try {
      return readers.readCiConfig(path, { load, readText: read, inContext: readable });
    } catch (error) {
      return {
        pins: [],
        problems: [`${path}: ${describeError(error)}`],
        seen: 0,
        files: [path],
        jobs: [],
        nodeJobs: [],
      };
    }
  });
  const builtVariables =
    options.exemptCiBuiltImages === true
      ? readers.builtImageVariables(pinFilesOf('gitlab-ci').map(read).join('\n'), pinFilesOf('dockerfile'))
      : [];
  const compose = pinFilesOf('compose').map((path) => {
    try {
      return readers.walkYaml(load(read(path)), path, builtVariables);
    } catch (error) {
      return { pins: [], problems: [`${path}: ${describeError(error)}`], seen: 0 };
    }
  });

  const nodeFreeViolations = Object.keys(nodeFree).flatMap((path) => {
    const reading = dockerfiles.find((candidate) => candidate.path === path);
    if (reading === undefined) {
      return [`${path}: listed as a Dockerfile without Node, but there is no such file — the entry is stale`];
    }
    // docker drops comments — only instructions are judged.
    const instructions = read(path)
      .split('\n')
      .filter((line) => !/^\s*#/.test(line))
      .join('\n');
    return [
      ...reading.pins.map((pin) => `${pin.at}: a Node pin in an image without Node`),
      ...reading.problems.filter((problem) => !problem.includes('Node source not determined')),
      ...[...instructions.matchAll(readers.NODE_TRACE)].map(
        ([trace]) => `${path}: a trace of Node in the instructions — "${trace}"`,
      ),
    ];
  });

  return {
    floor,
    contextFiles,
    pinFiles,
    pinFilesOf,
    dockerfiles,
    nodeDockerfiles,
    rootDockerfile: dockerfiles.find(({ path }) => path === 'Dockerfile'),
    manifests,
    versionFiles,
    ci,
    compose,
    builtVariables,
    violations: {
      dockerfiles: violationsOf(mergeReadings(nodeDockerfiles)),
      nodeFreeDockerfiles: nodeFreeViolations,
      manifests: violationsOf(manifests),
      versionFiles: violationsOf(versionFiles),
      ci: violationsOf(mergeReadings(ci)),
      compose: violationsOf(mergeReadings(compose)),
      workspaces: readers.engineStrictViolations(
        pinFilesOf('workspace').map((path) => ({ path, text: read(path) })),
        load,
      ),
      outsideContext:
        options.contextSource === 'repository' || !hasDockerignore
          ? []
          : pinFiles.filter((path) => !contextSet.has(path)),
      githubActions: violationsOf(readGithubActions(pinFilesOf('github-actions'), read, load)),
      mise: violationsOf(readMise(pinFilesOf('mise'), read)),
      kubernetes: violationsOf(readKubernetes(pinFilesOf('kubernetes'), read)),
      serverless: violationsOf(readServerlessRuntimes(pinFilesOf('serverless'), read)),
      circleci: violationsOf(readCircleCi(pinFilesOf('circleci'), read, load, readers.nodeImageMajor)),
      jenkins: violationsOf(readJenkinsfiles(pinFilesOf('jenkins'), read, readers.nodeImageMajor)),
      devcontainer: violationsOf(readDevcontainers(pinFilesOf('devcontainer'), read, readers.nodeImageMajor)),
      requiredPinKinds: (options.requiredPinKinds ?? [])
        .filter((kind) => pinFilesOf(kind).length === 0)
        .map(
          (kind) => `pin kind "${kind}" is required (requiredPinKinds), but there are no files of this kind`,
        ),
    },
  };
}
