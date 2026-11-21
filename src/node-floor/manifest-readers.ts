import { posix } from 'node:path';
import { satisfiesNodeRange } from '@hoshinotatsuya/node-guard';
import type { commonReaders } from './common-readers';
import { expandPartialRange } from './expand-partial-range';
import { minimumNodeVersion } from './minimum-node-version';
import type { Pin } from './types/pin.type';
import type { Reading } from './types/reading.type';

/** Разбор закреплений Node: манифесты пакетов и lock-файлы. Часть `nodeFloorReaders`. */
export function manifestReaders(
  floor: number,
  read: (path: string) => string,
  { describeError }: Pick<ReturnType<typeof commonReaders>, 'describeError'>,
) {
  /** Мажор нижней границы `engines.node`; нет поля или диапазон пуст — отказ. */
  const enginesMajor = (manifestText: string, path: string): number => {
    const range = (JSON.parse(manifestText) as { engines?: { node?: unknown } }).engines?.node;
    if (typeof range !== 'string') {
      throw new Error(`${path}: engines.node не задан`);
    }
    const minimum = minimumNodeVersion(range);
    if (minimum === undefined) {
      throw new Error(`${path}: engines.node «${range}» не пускает ни одной версии`);
    }

    return Number(minimum.split('.')[0]);
  };

  /** Сравнение версий `X.Y.Z`. */
  const compareVersions = (a: string, b: string): number => {
    const [a0 = 0, a1 = 0, a2 = 0] = a.split('.').map(Number);
    const [b0 = 0, b1 = 0, b2 = 0] = b.split('.').map(Number);
    return a0 - b0 || a1 - b1 || a2 - b2;
  };

  /**
   * Типы описывают тот Node, который engines.node пускает НИЖЕ ВСЕГО. Минор
   * `@types/node` идёт за минором Node (API с `@since v24.14.0` появляется в
   * типах 24.14+), поэтому версия типов обязана быть мажора пола и не новее
   * `мажор.минор` нижней границы engines — иначе тип-чекер примет API, которого
   * на допустимом Node нет. Замер ревью: с типами 25.9.1 tsc
   * принимал `http.setGlobalProxyFromEnv()`, на Node 24.11.0 это `undefined`;
   * в типах 24.19.0 он тоже есть (`@since v24.14.0`) — поэтому «мажор 24» мало.
   * Отказ `enginesMinimum` — версия `X.Y.Z` (minimumNodeVersion).
   */
  const typesNodeProblem = (written: string, enginesMinimum: string, at: string): string | null => {
    // `~24.0.0`, `24.0.x` — по семантике semver, а не «вне синтаксиса» (0.5.0).
    const range = expandPartialRange(written);
    const [floorMajor = 0, floorMinor = 0] = enginesMinimum.split('.').map(Number);
    const ceiling = `${floorMajor}.${floorMinor + 1}.0`;
    try {
      const minimum = minimumNodeVersion(range);
      if (minimum === undefined) {
        return `${at}: @types/node «${written}» не пускает ни одной версии`;
      }
      // Каждый набор диапазона — отрезок: если он заходит на `ceiling` и выше,
      // то содержит либо её, либо свою нижнюю границу (одну из границ записи
      // или следующую за ней версию).
      const bounds = [...range.matchAll(/(\d+)\.(\d+)\.(\d+)/g)].flatMap((match) => [
        `${match[1]}.${match[2]}.${match[3]}`,
        `${match[1]}.${match[2]}.${Number(match[3]) + 1}`,
      ]);
      const above = [ceiling, ...bounds].find(
        (version) => compareVersions(version, ceiling) >= 0 && satisfiesNodeRange(version, range),
      );
      if (Number(minimum.split('.')[0]) !== floor || above !== undefined) {
        return `${at}: @types/node «${written}» пускает ${above ?? minimum} — типы обязаны быть Node ${floorMajor}.${floorMinor} (нижняя граница engines.node, мажор пола ${floor}): новее — тип-чекер примет API, которого на допустимом Node нет`;
      }
      return null;
    } catch (error) {
      return `${at}: @types/node «${written}»: ${describeError(error)}`;
    }
  };

  const DEPENDENCY_FIELDS = [
    'dependencies',
    'devDependencies',
    'peerDependencies',
    'optionalDependencies',
  ] as const;

  /** Версии `@types/node` в lock-файле pnpm (пакеты и снимки). */
  const lockedTypesNode = (lockfile: string): string[] => [
    ...new Set(
      [...lockfile.matchAll(/^ {2}'?@types\/node@(\d+\.\d+\.\d+)[^\n:]*'?:/gm)].map(
        (match) => match[1] ?? '',
      ),
    ),
  ];

  /**
   * `devEngines.runtime` манифеста — отказ pnpm на Node ниже `engines.node`
   * самого проекта (слияние с main, FB-1766: pnpm 12.4.1). `engineStrict` в pnpm
   * 12 судит только зависимости: замер 29.09.2026 на pnpm 12.4.1, Node 22.17 —
   * `pnpm install --frozen-lockfile` и `pnpm run` в этом репозитории с
   * `engineStrict: true` и `engines.node >=24.0.0` — код 0; с
   * `devEngines.runtime` (`onFail: "error"`) — `ERR_PNPM_BAD_RUNTIME_VERSION`,
   * код 1. На pnpm 10.33.3 тот же отказ давал сам `engineStrict`.
   *
   * Версия — ЧТЕНИЕМ `engines.node` того же манифеста, а не повтором числа:
   * запись обязана совпасть с ним строкой. `onFail` — только `error`: `warn` и
   * `ignore` — предупреждение или молчание, `download` — pnpm скачал бы Node сам.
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
        `${path}: devEngines.runtime с name "node" — ${entries.length} (нужна ровно одна): без неё pnpm 12 на Node ниже engines.node не отказывает`,
      ];
    }
    const [entry] = entries;
    const problems: string[] = [];
    if (entry?.onFail !== 'error') {
      problems.push(
        `${path}: devEngines.runtime.onFail ${JSON.stringify(entry?.onFail)} — нужен "error" (иначе не отказ)`,
      );
    }
    if (typeof engines !== 'string' || entry?.version !== engines) {
      problems.push(
        `${path}: devEngines.runtime.version ${JSON.stringify(entry?.version)} расходится с engines.node ${JSON.stringify(engines)}`,
      );
    }
    return problems;
  };

  /**
   * Ближайший `pnpm-lock.yaml` из `files` в каталоге манифеста или выше, до
   * корня. `files` — множество: поиск по массиву на каждый манифест давал
   * O(манифестов × файлов), на монорепозитории в 100 тыс. файлов — сотни
   * миллионов сравнений.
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
        // Volta ставит Node из package.json › volta.node — это тоже закрепление.
        const volta = manifest.volta?.node;
        if (volta !== undefined) {
          const voltaMajor = /^v?(\d+)/.exec(String(volta))?.[1];
          if (voltaMajor === undefined) {
            problems.push(`${path}: volta.node «${String(volta)}» — версию не определить`);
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
              : `${path}: @types/node не строка`;
          if (problem !== null) {
            problems.push(problem);
          }
        }
        // То, что видит тип-чекер, — установленные версии, в том числе
        // транзитивные: у pnpm они все в lock-файле манифеста. У пакета
        // воркспейса lock-файл один — в корне воркспейса, выше манифеста:
        // ищется ближайший вверх по дереву до корня репозитория.
        const lockPath = lockfileOf(path, contextSet);
        if (lockPath === undefined) {
          problems.push(
            `${path}: ни рядом, ни выше нет pnpm-lock.yaml в контексте сборки — установленные @types/node не проверить`,
          );
          continue;
        }
        const locked = lockedTypesNode(read(lockPath));
        if (locked.length === 0) {
          problems.push(`${lockPath}: @types/node не найден — установленную версию не определить`);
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
              `${lockPath}: @types/node@${version} новее нижней границы engines.node ${path} (${enginesMinimum})`,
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
