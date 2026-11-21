import { ciReaders } from './ci-readers';
import { commonReaders } from './common-readers';
import { dockerfileReaders } from './dockerfile-readers';
import { manifestReaders } from './manifest-readers';
import type { Reading } from './types/reading.type';
import { versionFileReaders } from './version-file-readers';

/**
 * Разбор закреплений Node (`walkYaml` учитывает образы, которые CI собирает из
 * Dockerfile репозитория).
 *
 * Node не ниже пола ВЕЗДЕ, где версия закреплена:
 * Dockerfile'ы (строка репозитория nodesource, образы стадий и всё, чем стадия
 * может подменить Node), compose-файлы, конфигурация GitLab CI (с её
 * `include`), файлы версий (`.nvmrc`, `.node-version`, `.tool-versions`),
 * `engines.node` и `@types/node` каждого package.json, `engineStrict` каждого
 * воркспейса pnpm.
 *
 * Гейт ЧИТАЕТ сами артефакты, а не повторяет список версий. Файлы находятся по
 * ВИДУ (`nodePinFileKindOf`), а не по имени: первая версия гейта
 * читала два файла по имени и пропускала второй Dockerfile, compose-файл и
 * `.node-version` (ревью). Перечень — файлы
 * репозитория (git: в индексе и не игнорируемые); каждый из них обязан лежать
 * в контексте сборки docker, потому что спеки гоняются и внутри образа CI, где
 * git'а нет и перечень — это контекст. Файл вне контекста — нарушение здесь,
 * а не молчание там.
 *
 * Правила разбора — «не смогли определить» есть ОТКАЗ, а не пропуск:
 *  - Dockerfile: у КАЖДОЙ стадии источник Node обязан определиться — своя
 *    строка nodesource, образ `node:N`, либо то же по цепочке алиасов стадий.
 *    Стадия на `ubuntu:22.04` без строки nodesource получила бы Node 12 из
 *    Ubuntu, и это нарушение. Мажор не числом (`node_${ARG}.x`, `setup_lts.x`,
 *    `FROM ${IMAGE}`) — нарушение. Стадия, которая ПОДМЕНЯЕТ Node мимо своего
 *    источника, — нарушение, а не «судим по предку» (ревью: `COPY
 *    --from=node:20 … /usr/bin/node` и `n 20` в стадии runtime проходили
 *    зелёными): `COPY/ADD --from` и `RUN --mount from=` внешнего образа
 *    судятся как стадия этого образа, путь к бинарю node в инструкции, `ENV
 *    PATH`, менеджеры версий (n, nvm, fnm, volta, nodenv, asdf, mise),
 *    пакеты npm `node`/`n`, архивы nodejs.org, пакет `nodejs` дистрибутива без
 *    nodesource или с закреплённой версией;
 *  - GitLab CI: каждый `image`/`services` и каждая строка скриптов с
 *    `node:<тег>` или строкой nodesource; те же формы подмены Node, что в
 *    Dockerfile; `include` — local читается (и обязан лежать в контексте
 *    сборки), любой другой — нарушение: его содержимое гейт не прочтёт;
 *    джоба, которая сама запускает node/npm/npx/pnpm/yarn/corepack
 *    (`listShellCommandNames`), обязана иметь определимый Node — образ
 *    `node:N` (свой, из `extends` или `default`) или свою строку nodesource;
 *  - compose: каждый `image` и каждая строка с `node:<тег>`;
 *  - engines.node — нижняя граница диапазона считается (`minimumNodeVersion`),
 *    а не пробуется на списке версий; package.json без engines.node —
 *    нарушение;
 *  - `@types/node` — только мажор пола: типы новее пола пускают API, которого
 *    на полу нет (ревью: с `@types/node` 25 tsc принимал
 *    `http.setGlobalProxyFromEnv()`, появившийся в Node 25.4, а на 24.11 он
 *    `undefined`). Проверяются и диапазон в манифесте, и КАЖДАЯ версия
 *    `@types/node` в lock-файле рядом — то, что видит тип-чекер;
 *  - каждый pnpm-workspace.yaml — `engineStrict: true`. Без него engines —
 *    только предупреждение: замер 27.09.2026 (pnpm 10.33.3, одноразовый
 *    проект с engines `>=99.0.0`) — `pnpm install` и `pnpm run` с кодом 0;
 *    со строкой — ERR_PNPM_UNSUPPORTED_ENGINE, код 1. С pnpm 12 (слияние с
 *    main, FB-1766) строка судит только зависимости, а отказ на Node ниже
 *    engines самого проекта даёт `devEngines.runtime` манифеста
 *    (`devEnginesRuntimeProblems`: запись node, `onFail: "error"`, версия —
 *    строкой engines.node).
 *
 * Чего гейт не видит и что это закрывает. Запуск `node` мимо pnpm (CMD образа,
 * `node dist/src/migrate` в compose, pm2) engineStrict не проверяет, а форм
 * подменить Node в образе больше, чем перечислено выше. Там отказывает сам
 * процесс: входы, которые запускаются `node`, первым импортом проверяют
 * engines.node (`assertSupportedNode` из `@hoshinotatsuya/node-guard` и проектный
 * гейт, что каждый вход её зовёт). Произвольные скрипты
 * (`scripts/*.sh`), `.vscode`, `.idea` и конфиг pm2 гейт не читает: версии
 * Node в них сейчас нет, а процесс приложения под любым из них откажет сам.
 * Внутри образа CI файл закрепления, которого нет в контексте сборки, не
 * виден вовсе — его ловит локальный прогон (правило «в контексте»).
 *
 * `floor` — мажор пола, `read` — чтение файла репозитория по относительному
 * пути (у вызывающего свой корень). Отказ чтения — исключение: вызывающий
 * превращает его в строку нарушения.
 */
export function nodeFloorReaders(floor: number, read: (path: string) => string) {
  const common = commonReaders();
  const dockerfile = dockerfileReaders(floor, { ...common });
  const ci = ciReaders({ ...common, ...dockerfile });
  const manifests = manifestReaders(floor, read, { ...common });
  const versionFiles = versionFileReaders(read, { ...common });
  const { describeError } = { ...common, ...dockerfile, ...ci, ...manifests, ...versionFiles };
  /** Воркспейс pnpm без `engineStrict: true` — engines в нём только предупреждение. */
  const engineStrictViolations = (
    workspaces: { path: string; text: string }[],
    load: (text: string) => unknown,
  ): string[] =>
    workspaces.flatMap(({ path, text }) => {
      try {
        const settings = load(text) as { engineStrict?: unknown } | null;
        return settings?.engineStrict === true
          ? []
          : [`${path}: engineStrict не true (${JSON.stringify(settings?.engineStrict)})`];
      } catch (error) {
        return [`${path}: ${describeError(error)}`];
      }
    });

  /**
   * След Node в Dockerfile без Node. Граница слова — с учётом `-`: составное
   * имя, где `node` — часть другого (`lib-node-compat`, `node-exporter`
   * Prometheus, `node-problem-detector` Kubernetes — «узел», а не Node.js), не
   * след. `\b` прежней версии считал `-` границей и краснел на каждом образе
   * мониторинга. Составные имена, которые ЕСТЬ Node, названы явно: пакеты
   * дистрибутива `nodejs-*` (Alpine `nodejs-current`), `node-gyp`, имена
   * инструментов `npm-*`, `pnpm-*` (в том числе `pnpm-lock.yaml`), `yarn-*`,
   * `corepack-*`. Не видны пакеты Debian `node-<модуль>` (`node-semver`): с
   * `node-exporter` их не различить по имени.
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

/** Набор функций разбора с заданным полом и чтением. */
export type NodeFloorReaders = ReturnType<typeof nodeFloorReaders>;
