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

/** Настройки отчёта о поле Node. */
export interface NodeVersionFloorOptions {
  /** Мажор пола. По умолчанию 24. */
  readonly floor?: number;
  /** Разбор YAML проекта (js-yaml `load`): тот же парсер, что у прочих его гейтов. */
  readonly loadYaml: (text: string) => unknown;
  /**
   * Dockerfile'ы, в которых Node нет и быть не должно, — каждый с причиной. Для
   * них правило обратное: ни закрепления, ни подмены, ни следа Node, npm, pnpm,
   * yarn, corepack или nodesource в инструкциях. Запись о файле, которого нет,
   * — нарушение.
   */
  readonly nodeFreeDockerfiles?: Readonly<Record<string, string>>;
  /**
   * Откуда «файлы, которые гейт может прочитать»:
   *  - `docker-context` (умолчание) — контекст сборки по `.dockerignore`: спеки
   *    гоняются и внутри образа CI, где git'а нет, и файл закрепления вне
   *    контекста там не виден (нарушение `outsideContext`);
   *  - `repository` — файлы git, а вне рабочего дерева — контекст сборки
   *    (тесты идут в клоне с git, контекст сверяется с git отдельно).
   */
  readonly contextSource?: 'docker-context' | 'repository';
  /**
   * Образ compose из переменной, которой CI собирает образ из Dockerfile
   * репозитория (`-t "$IMAGE_NAME:…" … -f Dockerfile`), — не отказ «имя
   * образа — переменная»: его Node — Node стадий этого Dockerfile, которые
   * судятся отдельно. По умолчанию выключено.
   */
  readonly exemptCiBuiltImages?: boolean;
  /**
   * Каталоги (относительно корня), чьи файлы закрепления не судятся: vendored-
   * пакет клиента со своей политикой Node. Исключение по ПУТИ, как
   * `ArchConfig.excludeDirs`. По умолчанию пусто — судится всё.
   */
  readonly skipDirs?: readonly string[];
  /**
   * Виды закреплений, которые в репозитории ОБЯЗАНЫ быть: пропажа целого вида
   * (переименовали каталог CI, сменили формат) иначе выглядела бы как «нарушений
   * нет». Общий порог `minPins` пропажу одного вида не ловит.
   */
  readonly requiredPinKinds?: readonly NodePinFileKind[];
}

/** Чтение одного Dockerfile: закрепления, нарушения и стадии. */
export type DockerfileReading = Reading & { readonly path: string; readonly stages: string[] };

/** CI-конфигурация: образы, джобы, джобы с Node и прочитанные файлы. */
export type CiReading = Reading & {
  seen: number;
  files: string[];
  jobs: string[];
  nodeJobs: string[];
};

/** Отчёт о закреплениях Node репозитория — по видам артефактов. */
export interface NodeVersionFloorReport {
  readonly floor: number;
  /** Файлы, которые гейт может прочитать (см. `contextSource`). */
  readonly contextFiles: readonly string[];
  /** Файлы закрепления (по виду имени). */
  readonly pinFiles: readonly string[];
  readonly pinFilesOf: (kind: NodePinFileKind) => string[];
  readonly dockerfiles: readonly DockerfileReading[];
  /** Dockerfile'ы, где Node обязан быть (все, кроме `nodeFreeDockerfiles`). */
  readonly nodeDockerfiles: readonly DockerfileReading[];
  readonly rootDockerfile: DockerfileReading | undefined;
  readonly manifests: Reading & { typesDeclared: number; typesLocked: number };
  readonly versionFiles: Reading;
  readonly ci: readonly CiReading[];
  readonly compose: readonly (Reading & { seen: number })[];
  /** Переменные образов, собираемых CI (`exemptCiBuiltImages`). */
  readonly builtVariables: readonly string[];
  /** Нарушения по видам — пустые списки на исправном репозитории. */
  readonly violations: {
    readonly dockerfiles: readonly string[];
    readonly nodeFreeDockerfiles: readonly string[];
    readonly manifests: readonly string[];
    readonly versionFiles: readonly string[];
    readonly ci: readonly string[];
    readonly compose: readonly string[];
    readonly workspaces: readonly string[];
    /** Файл закрепления вне контекста сборки (только `docker-context`). */
    readonly outsideContext: readonly string[];
    readonly githubActions: readonly string[];
    readonly mise: readonly string[];
    readonly kubernetes: readonly string[];
    /** Среды функций без образа: serverless.yml, SAM/CloudFormation, Terraform (0.10). */
    readonly serverless: readonly string[];
    readonly circleci: readonly string[];
    readonly jenkins: readonly string[];
    readonly devcontainer: readonly string[];
    /** Обязательный вид закрепления (`requiredPinKinds`) не найден. */
    readonly requiredPinKinds: readonly string[];
  };
}

/** Слияние чтений одного вида. */
export const mergeReadings = (readings: readonly Reading[]): Reading => ({
  pins: readings.flatMap((reading) => reading.pins),
  problems: readings.flatMap((reading) => reading.problems),
});

/**
 * Node не ниже пола во ВСЕХ закреплениях репозитория (правила разбора — у
 * `nodeFloorReaders`).
 * Проект держит только корень, пол, Dockerfile'ы без Node и пороги «выборка не
 * выродилась»; отчёт отдаёт счётчики выборки и нарушения по видам.
 *
 * Файл, которого нет (в образе CI — не пущен `.dockerignore`), и неразобранный
 * YAML — нарушение своего вида, а не исключение: иначе падал бы весь набор.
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
    // Без .dockerignore образа из репозитория нет (библиотека, serverless):
    // читаемо всё, что в git. Вне git и без .dockerignore перечня нет вовсе.
    if (inGit) {
      return listRepositoryFiles(config.root);
    }
    throw new Error(
      `${config.root}: нет ни .dockerignore, ни рабочего дерева git — перечень файлов взять неоткуда; ` +
        'задайте contextSource или запускайте гейт в клоне с git',
    );
  };
  const contextFiles =
    options.contextSource === 'repository' && inGit ? listRepositoryFiles(config.root) : dockerContext();
  // В рабочем дереве — всё, что есть в репозитории; в образе CI git'а нет, и
  // перечень — сам контекст (там правило «в контексте» выполнено по построению).
  const repositoryFiles = inGit ? listRepositoryFiles(config.root) : contextFiles;
  const skipped = (path: string): boolean =>
    (options.skipDirs ?? []).map(normalizeDir).some((dir) => path === dir || path.startsWith(`${dir}/`));
  /**
   * Манифест кластера вне каталогов-соглашений (`deploy/app.yaml`) — по
   * содержимому: `apiVersion:` и `kind:` с начала строки. Прежде такие файлы
   * не судились вовсе.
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
      return [`${path}: записан как Dockerfile без Node, но такого файла нет — запись устарела`];
    }
    // Комментарии docker выбрасывает — судим только инструкции.
    const instructions = read(path)
      .split('\n')
      .filter((line) => !/^\s*#/.test(line))
      .join('\n');
    return [
      ...reading.pins.map((pin) => `${pin.at}: закрепление Node в образе без Node`),
      ...reading.problems.filter((problem) => !problem.includes('источник Node не определён')),
      ...[...instructions.matchAll(readers.NODE_TRACE)].map(
        ([trace]) => `${path}: след Node в инструкциях — «${trace}»`,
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
        .map((kind) => `вид закрепления «${kind}» обязателен (requiredPinKinds), а файлов этого вида нет`),
    },
  };
}
