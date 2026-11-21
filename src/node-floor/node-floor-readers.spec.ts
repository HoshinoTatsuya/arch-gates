import { createRequire } from 'node:module';

import { nodePinFileKindOf } from '../node/node-pin-file-kind-of';
import { minimumNodeVersion } from './minimum-node-version';
import { nodeFloorReaders } from './node-floor-readers';

/**
 * Разбор закреплений Node на фикстурах — и допустимое, и запрещённое.
 */
// js-yaml без деклараций типов в пакете: через createRequire с явной формой.
const { load } = createRequire(__filename)('js-yaml') as {
  load: (text: string) => unknown;
};

const {
  builtImageVariables,
  devEnginesRuntimeProblems,
  engineStrictViolations,
  enginesMajor,
  localIncludes,
  lockedTypesNode,
  NODE_TRACE,
  nodeImageMajor,
  readCiConfig,
  readDockerfile,
  typesNodeProblem,
  versionFileMajors,
  violationsOf,
  walkYaml,
} = nodeFloorReaders(24, (path) => {
  throw new Error(`${path}: фикстура не читает файлы`);
});

describe('разбор (контроль на фикстурах: и допустимое, и запрещённое)', () => {
  it('вид файла закрепления — по имени, которое понимает сам инструмент', () => {
    expect(
      [
        'Dockerfile',
        'deploy/migrator/Dockerfile',
        'Dockerfile.dev',
        'app.Dockerfile',
        'Containerfile',
        'Dockerfile.dockerignore',
        'docker-compose.prod.yml',
        'compose.yaml',
        '.gitlab-ci.yml',
        '.nvmrc',
        '.node-version',
        '.tool-versions',
        'src/package/client/package.json',
        'pnpm-workspace.yaml',
        'pnpm-lock.yaml',
        'dockerfile-notes.md',
      ].map((path) => [path, nodePinFileKindOf(path)]),
    ).toEqual([
      ['Dockerfile', 'dockerfile'],
      ['deploy/migrator/Dockerfile', 'dockerfile'],
      ['Dockerfile.dev', 'dockerfile'],
      ['app.Dockerfile', 'dockerfile'],
      ['Containerfile', 'dockerfile'],
      ['Dockerfile.dockerignore', null],
      ['docker-compose.prod.yml', 'compose'],
      ['compose.yaml', 'compose'],
      ['.gitlab-ci.yml', 'gitlab-ci'],
      ['.nvmrc', 'version-file'],
      ['.node-version', 'version-file'],
      ['.tool-versions', 'version-file'],
      ['src/package/client/package.json', 'manifest'],
      ['pnpm-workspace.yaml', 'workspace'],
      ['pnpm-lock.yaml', null],
      ['dockerfile-notes.md', null],
    ]);
  });

  it('стадия без своей строки nodesource судится по предку, стадия со своим образом — по нему', () => {
    const probe = readDockerfile(
      [
        'FROM ubuntu:22.04 AS base',
        'RUN echo "deb https://deb.nodesource.com/node_24.x nodistro main" && \\',
        '    apt-get update && apt-get install -y nodejs',
        'FROM base AS builder',
        'RUN apt-get update && apt-get install -y nodejs',
        'FROM node:22-bookworm-slim AS runtime',
      ].join('\n'),
    );

    expect(probe.stages).toEqual(['base', 'builder', 'runtime']);
    expect(probe.problems).toEqual(['Dockerfile: стадия runtime: Node 22']);
  });

  it('строка nodesource в комментарии не закрепляет ничего, в том числе внутри продолжения', () => {
    const probe = readDockerfile(
      [
        'FROM ubuntu:22.04 AS base',
        'RUN true && \\',
        '# echo "deb https://deb.nodesource.com/node_24.x nodistro main"',
        '    apt-get install -y \\',
        '      git nodejs',
      ].join('\n'),
    );

    expect(probe.pins).toEqual([]);
    expect(probe.problems).toEqual([
      expect.stringContaining('пакет nodejs дистрибутива без nodesource'),
      expect.stringContaining('стадия base: источник Node не определён'),
    ]);
  });

  it('мажор не числом и неразобранный FROM — нарушения, а не пропуск', () => {
    expect(
      readDockerfile('FROM ubuntu:22.04 AS base\nRUN curl https://deb.nodesource.com/setup_lts.x | bash -')
        .problems,
    ).toEqual([expect.stringContaining('мажор не число')]);
    expect(readDockerfile('FROM ${BASE_IMAGE} AS base').problems).toEqual([
      expect.stringContaining('строка FROM не разобрана'),
    ]);
  });

  it('стадия, подменяющая Node мимо своего источника, — нарушение (формы ревью и соседние)', () => {
    const base = [
      'FROM ubuntu:22.04 AS base',
      'RUN echo "deb https://deb.nodesource.com/node_24.x nodistro main" && apt-get install -y nodejs',
      'FROM base AS builder',
      'RUN pnpm install --frozen-lockfile && npm install -g pnpm@10.33.3',
      'COPY --from=builder /usr/src/app/node_modules ./node_modules',
      'FROM base AS runtime',
    ];
    const probe = (...lines: string[]): string[] =>
      violationsOf(readDockerfile([...base, ...lines].join('\n')));

    // Контроль: базовая форма (свои стадии в --from, pnpm@, nodesource) чиста.
    expect(probe()).toEqual([]);
    expect(probe('COPY --from=node:20-bullseye-slim /usr/local/bin/node /usr/bin/node')).toEqual([
      expect.stringContaining('путь к бинарю node «/usr/local/bin/node»'),
      expect.stringContaining('путь к бинарю node «/usr/bin/node»'),
      'Dockerfile: стадия runtime, COPY из «node:20-bullseye-slim»: Node 20 < 24',
    ]);
    expect(probe('COPY --from=node:20-alpine /usr/local /usr/local')).toEqual([
      'Dockerfile: стадия runtime, COPY из «node:20-alpine»: Node 20 < 24',
    ]);
    expect(probe('COPY --from=busybox:1 /bin/sh /bin/sh')).toEqual([
      expect.stringContaining('внешний образ не node'),
    ]);
    expect(
      probe('RUN --mount=type=bind,from=node:20,source=/usr/local,target=/n cp -r /n /usr/local'),
    ).toEqual([expect.stringContaining('RUN из «node:20»: Node 20 < 24')]);
    expect(probe('RUN npm install -g n && n 20 && hash -r')).toEqual([
      expect.stringContaining('менеджер версий n'),
      expect.stringContaining('пакет npm node или n'),
    ]);
    expect(probe('RUN . ~/.nvm/nvm.sh && nvm install 20')).toEqual([
      expect.stringContaining('менеджер версий Node («nvm install»)'),
    ]);
    expect(probe('RUN asdf install nodejs 20.1.0')).toEqual([expect.stringContaining('asdf/mise')]);
    expect(probe('ADD https://nodejs.org/dist/v20.1.0/node-v20.1.0-linux-x64.tar.xz /opt/')).toEqual([
      expect.stringContaining('архив Node с nodejs.org'),
    ]);
    expect(probe('RUN ln -sf /opt/n20/bin/node /usr/bin/node')).toEqual([
      expect.stringContaining('путь к бинарю node «/opt/n20/bin/node»'),
      expect.stringContaining('путь к бинарю node «/usr/bin/node»'),
    ]);
    expect(probe('ENV PATH=/opt/n20/bin:$PATH')).toEqual([
      expect.stringContaining('PATH переопределён'),
      expect.stringContaining('ENV PATH'),
    ]);
    expect(probe('RUN apt-get install -y nodejs=12.22.9~dfsg-1ubuntu3')).toEqual([
      expect.stringContaining('версия пакета nodejs закреплена'),
    ]);
    // Контроль: nodejs после nodesource у предка — Node 24 из nodesource.
    expect(probe('RUN apt-get update && apt-get install -y --no-install-recommends nodejs')).toEqual([]);
    expect(
      violationsOf(readDockerfile('FROM node:24-bookworm-slim\nRUN apt-get install -y git nodejs')),
    ).toEqual([expect.stringContaining('пакет nodejs дистрибутива без nodesource')]);
  });

  /**
   * Внешний аудит 14.11.2026: пакеты дистрибутива с хвостом мажора или потока
   * (`nodejs-current`, `nodejs22`) ставят Node иного мажора и прежде не
   * замечались; документация и заголовки (`nodejs-doc`, `nodejs-dev`) — не Node.
   */
  it.each([
    ['RUN apk add --no-cache nodejs-current', 1],
    ['RUN zypper install -y nodejs22', 1],
    ['RUN apk add nodejs-lts=20.1.0-r0', 1],
    ['RUN apk add --no-cache nodejs-doc nodejs-dev', 0],
  ])('пакет дистрибутива %s — находок %i', (run, count) => {
    expect(violationsOf(readDockerfile(`FROM node:24-alpine\n${run}`))).toHaveLength(count);
  });

  it('образ node узнаётся с реестром и дайджестом; без числового мажора — отказ', () => {
    expect(nodeImageMajor('node:24-bookworm-slim')).toBe(24);
    expect(nodeImageMajor('docker.io/library/node:22.11.0@sha256:ab')).toBe(22);
    expect(nodeImageMajor('localhost:5000/node:20')).toBe(20);
    expect(nodeImageMajor('registry.example.com/${ID}/ci-toolkit:1.0.2')).toBeUndefined();
    expect(nodeImageMajor('docker.elastic.co/beats/filebeat:${V:-9.0.2}')).toBeUndefined();
    expect(nodeImageMajor('redis:7-alpine')).toBeUndefined();
    expect(() => nodeImageMajor('node')).toThrow(/числового мажора/);
    expect(() => nodeImageMajor('node:lts-slim')).toThrow(/числового мажора/);
    expect(() => nodeImageMajor('${NODE_IMAGE}')).toThrow(/переменная/);
    expect(() => nodeImageMajor('${IMAGE:-node:24}')).toThrow(/переменная/);
  });

  /**
   * Аудит 15.11.2026: образы с Node под другим именем считались «не node» —
   * стадия на правильно закреплённом образе получала «источник Node не
   * определён». Мажор — из имени (distroless) или тега (lambda, cimg,
   * devcontainers).
   */
  it('distroless, lambda, cimg, devcontainers — образы Node со своим мажором', () => {
    expect(nodeImageMajor('gcr.io/distroless/nodejs22-debian12:nonroot')).toBe(22);
    expect(nodeImageMajor('gcr.io/distroless/nodejs24-debian12@sha256:ab')).toBe(24);
    expect(nodeImageMajor('public.ecr.aws/lambda/nodejs:20')).toBe(20);
    expect(nodeImageMajor('amazon/aws-lambda-nodejs:24.2025.01.01')).toBe(24);
    expect(nodeImageMajor('cimg/node:24.11-browsers')).toBe(24);
    expect(nodeImageMajor('mcr.microsoft.com/devcontainers/javascript-node:1-22-bookworm')).toBe(22);
    expect(nodeImageMajor('mcr.microsoft.com/devcontainers/typescript-node:24-bookworm')).toBe(24);
    expect(nodeImageMajor('cgr.dev/chainguard/node:20')).toBe(20);
    expect(() => nodeImageMajor('cgr.dev/chainguard/node:latest')).toThrow(/числового мажора/);
    expect(nodeImageMajor('example.org/nodejs22-tools:1')).toBeUndefined();
    expect(violationsOf(readDockerfile('FROM gcr.io/distroless/nodejs24-debian12\nCMD ["x.js"]'))).toEqual(
      [],
    );
    expect(violationsOf(readDockerfile('FROM gcr.io/distroless/nodejs22-debian12\nCMD ["x.js"]'))).toEqual([
      'Dockerfile: стадия #1: Node 22',
      'Dockerfile: FROM gcr.io/distroless/nodejs22-debian12: Node 22 < 24',
    ]);
  });

  /** Аудит 15.11.2026: `FROM node:${NODE_VERSION}` был «не разобран» всегда. */
  it('FROM с ARG до первой стадии — значение по умолчанию подставляется; без значения — не разобран', () => {
    expect(violationsOf(readDockerfile('ARG NODE_VERSION=24\nFROM node:${NODE_VERSION}-slim\n'))).toEqual([]);
    expect(violationsOf(readDockerfile('ARG V="22"\nFROM node:$V AS build\n'))).toEqual([
      'Dockerfile: стадия build: Node 22',
      'Dockerfile: FROM node:22: Node 22 < 24',
    ]);
    expect(violationsOf(readDockerfile('FROM node:${V:-24}\n'))).toEqual([]);
    expect(violationsOf(readDockerfile('ARG NODE_VERSION\nFROM node:${NODE_VERSION}\n'))).toEqual([
      'Dockerfile:2: строка FROM не разобрана: «FROM node:${NODE_VERSION}»',
    ]);
    // ARG после FROM — переменная стадии, к FROM следующей стадии не относится.
    expect(violationsOf(readDockerfile('FROM node:24\nARG V=18\nFROM node:${V}\n'))).toEqual([
      'Dockerfile:3: строка FROM не разобрана: «FROM node:${V}»',
    ]);
  });

  /**
   * Аудит 15.11.2026: строки тела `RUN <<EOF` читались инструкциями, первое
   * слово терялось, и `nvm install 18` в теле гейт не видел.
   */
  it('RUN <<EOF: тело — часть инструкции; подмена Node в теле видна, незакрытое тело — отказ', () => {
    expect(
      violationsOf(readDockerfile('FROM node:24\nRUN <<EOF\nset -e\nnvm install 18\nEOF\nCMD ["node"]\n')),
    ).toEqual([expect.stringMatching(/менеджер версий Node/)]);
    expect(
      violationsOf(readDockerfile('FROM node:24\nRUN <<-EOF\n\techo ok\n\tEOF\nRUN echo done\n')),
    ).toEqual([]);
    expect(violationsOf(readDockerfile('FROM node:24\nRUN <<EOF\necho ok\n'))).toEqual([
      expect.stringMatching(/here-документ <<EOF не закрыт/),
    ]);
  });

  it('devEngines.runtime: ровно одна запись node, onFail error, версия — строкой engines.node', () => {
    const engines = { node: '>=24.0.0' };
    const runtime = (entry: Record<string, unknown>) => ({
      engines,
      devEngines: { runtime: entry },
    });

    expect(
      devEnginesRuntimeProblems(runtime({ name: 'node', version: '>=24.0.0', onFail: 'error' }), 'ok'),
    ).toEqual([]);
    expect(
      devEnginesRuntimeProblems(
        {
          engines,
          devEngines: {
            runtime: [{ name: 'node', version: '>=24.0.0', onFail: 'error' }],
          },
        },
        'массив',
      ),
    ).toEqual([]);
    expect(devEnginesRuntimeProblems({ engines }, 'нет')).toEqual([
      expect.stringContaining('нет: devEngines.runtime с name "node" — 0'),
    ]);
    expect(
      devEnginesRuntimeProblems(runtime({ name: 'node', version: '>=24.0.0', onFail: 'warn' }), 'warn'),
    ).toEqual([expect.stringContaining('onFail "warn"')]);
    expect(
      devEnginesRuntimeProblems(runtime({ name: 'node', version: '>=22.0.0', onFail: 'error' }), 'версия'),
    ).toEqual([expect.stringContaining('расходится с engines.node')]);
    expect(
      devEnginesRuntimeProblems(runtime({ name: 'deno', version: '>=24.0.0', onFail: 'error' }), 'не node'),
    ).toEqual([expect.stringContaining('— 0')]);
  });

  it('нижняя граница engines считается, а не пробуется', () => {
    // Проба «22.12.0 не входит» зелена на втором диапазоне — минимум нет.
    expect(minimumNodeVersion('>=24.0.0')).toBe('24.0.0');
    expect(minimumNodeVersion('>=24.0.0 || <1.0.0')).toBe('0.0.0');
    expect(minimumNodeVersion('^20.19.0 || >=22.12.0')).toBe('20.19.0');
    expect(minimumNodeVersion('>23.99.99')).toBe('23.99.100');
    expect(minimumNodeVersion('>=24.0.0 <24.0.0')).toBeUndefined();
    // С node-guard 0.2.0 частичные записи законны: минимум — из раскрытой записи
    // (по исходному тексту чисел X.Y.Z нет, и ответ был бы «ни одной версии»).
    expect(minimumNodeVersion('>=24')).toBe('24.0.0');
    expect(minimumNodeVersion('24.x || >=26')).toBe('24.0.0');
    expect(minimumNodeVersion('^24.11')).toBe('24.11.0');
    expect(() => minimumNodeVersion('latest')).toThrow();
    expect(enginesMajor('{"engines":{"node":">=24.0.0"}}', 'probe')).toBe(24);
    expect(() => enginesMajor('{"name":"x"}', 'probe')).toThrow(/не задан/);
  });

  it('@types/node — Node нижней границы engines: мажор пола, минор не новее', () => {
    expect(typesNodeProblem('24.0.15', '24.0.0', 'p')).toBeNull();
    expect(typesNodeProblem('>=24.0.0 <24.1.0', '24.0.0', 'p')).toBeNull();
    expect(typesNodeProblem('24.19.3', '24.19.0', 'p')).toBeNull();
    // `^` пускает и следующие миноры — новее границы engines.
    expect(typesNodeProblem('^24.19.0', '24.19.0', 'p')).toMatch(/пускает 24\.20\.0/);
    // Форма ревью: типы 24.19 (API @since 24.14) при engines >=24.0.0.
    expect(typesNodeProblem('^24.19.0', '24.0.0', 'p')).toMatch(/пускает 24\.19\.0/);
    expect(typesNodeProblem('24.1.0', '24.0.0', 'p')).toMatch(/пускает 24\.1\.0/);
    expect(typesNodeProblem('^25.6.0', '24.0.0', 'p')).toMatch(/пускает 25\.6\.0/);
    expect(typesNodeProblem('25.9.1', '24.0.0', 'p')).toMatch(/пускает 25\.9\.1/);
    expect(typesNodeProblem('>=24.0.0', '24.0.0', 'p')).toMatch(/пускает 24\.1\.0/);
    expect(typesNodeProblem('24.0.1 || ^26.0.0', '24.0.0', 'p')).toMatch(/пускает 26\.0\.0/);
    expect(typesNodeProblem('^22.0.0', '24.0.0', 'p')).toMatch(/пускает 22\.0\.0/);
    // Неполная запись со знаком с node-guard 0.2.0 разбирается — и `>=24`
    // пускает типы новее пола; неразборная — по-прежнему «вне синтаксиса».
    expect(typesNodeProblem('>=24', '24.0.0', 'p')).toMatch(/пускает 24\.1\.0/);
    expect(typesNodeProblem('latest', '24.0.0', 'p')).toMatch(/вне поддерживаемого синтаксиса/);
    expect(
      lockedTypesNode(
        "packages:\n\n  '@types/node@24.19.0':\n    x\n  '@types/node@25.9.1':\n    y\nsnapshots:\n\n  '@types/node@24.19.0':\n    z\n",
      ),
    ).toEqual(['24.19.0', '25.9.1']);
  });

  it('воркспейс без engineStrict: true — нарушение', () => {
    expect(
      engineStrictViolations(
        [
          { path: 'a', text: 'engineStrict: true\n' },
          { path: 'b', text: 'engineStrict: false\n' },
          { path: 'c', text: 'overrides: {}\n' },
          { path: 'd', text: '' },
        ],
        load,
      ),
    ).toEqual([
      'b: engineStrict не true (false)',
      'c: engineStrict не true (undefined)',
      'd: engineStrict не true (undefined)',
    ]);
  });

  it('файл версии — только номер версии; .tool-versions — строки nodejs/node', () => {
    expect(versionFileMajors('24\n', '.nvmrc')).toEqual([24]);
    expect(versionFileMajors('v24.11.0', '.node-version')).toEqual([24]);
    expect(() => versionFileMajors('lts/*', '.nvmrc')).toThrow(/не номер версии/);
    expect(versionFileMajors('python 3.12.1\nnodejs 20.11.0 24.11.0 # запасная\n', '.tool-versions')).toEqual(
      [20, 24],
    );
    expect(versionFileMajors('node 24\n', 'a/.tool-versions')).toEqual([24]);
    expect(versionFileMajors('python 3.12.1\n', '.tool-versions')).toEqual([]);
    expect(() => versionFileMajors('nodejs lts\n', '.tool-versions')).toThrow(/не номер версии/);
  });

  it('CI: образ джобы, сервис, образ node в скрипте и образ из переменной', () => {
    const probe = walkYaml(
      {
        image: 'registry.example.com/${ID}/ci-toolkit:1.0.2',
        ok: { image: 'node:24-bookworm-slim' },
        service: { services: [{ name: 'node:20' }] },
        script: { script: ['docker run --rm docker.io/library/node:22-slim node -v'] },
        untagged: { image: { name: 'node' } },
        variable: { image: '$NODE_IMAGE' },
      },
      'ci',
    );

    expect(probe.pins.map((pin) => [pin.at, pin.major])).toEqual([
      ['ci: ok.image: node:24-bookworm-slim', 24],
      ['ci: service.services[0]: node:20', 20],
      ['ci: script.script[0]: docker.io/library/node:22-slim', 22],
    ]);
    expect(violationsOf(probe)).toEqual([
      expect.stringContaining('untagged.image: «node»: образ node без числового мажора'),
      expect.stringContaining('variable.image: «$NODE_IMAGE»: имя образа — переменная'),
      'ci: service.services[0]: node:20: Node 20 < 24',
      'ci: script.script[0]: docker.io/library/node:22-slim: Node 22 < 24',
    ]);
  });

  it('CI: джоба, запускающая node, обязана иметь определимый Node (формы ревью и соседние)', () => {
    const files: Record<string, string> = {
      '.gitlab-ci.yml': [
        'image: registry.example.com/${ID}/ci-toolkit:1.0.2',
        'include:',
        '  - local: ci/jobs.yml',
        '.node20: { image: node:20-alpine }',
        'docker_only:',
        '  script: ["docker run --rm img sh -c \'node x.js && pnpm test\'"]',
        'on_node24: { image: node:24-bookworm-slim, script: [node scripts/x.cjs] }',
        'on_debian:',
        '  image: debian:bookworm-slim',
        '  script: [apt-get update && apt-get install -y nodejs, node scripts/x.cjs]',
        'nodesource20:',
        '  image: node:24-bookworm-slim',
        '  before_script: [curl -fsSL https://deb.nodesource.com/setup_20.x | bash - && apt-get install -y nodejs]',
        '  script: [python3 x.py]',
        'nodesource24_on_debian:',
        '  image: debian:bookworm-slim',
        '  script: [curl -fsSL https://deb.nodesource.com/setup_24.x | bash - && apt-get install -y nodejs, node x.js]',
        'from_template: { extends: .node20, script: [npm ci] }',
        'on_default_image: { script: [pnpm run build] }',
        'no_default: { inherit: { default: false }, script: [node x.js] }',
        'path_export: { image: node:24, script: [export PATH=/opt/n20/bin:$PATH && node x.js] }',
      ].join('\n'),
      'ci/jobs.yml': 'included20: { image: node:20-alpine, script: [node -v] }\n',
    };
    const probe = readCiConfig('.gitlab-ci.yml', {
      load,
      readText: (path) => {
        const text = files[path];
        if (text === undefined) {
          throw new Error(`${path}: нет файла`);
        }
        return text;
      },
      inContext: (path) => path !== 'ci/jobs.yml',
    });

    expect(probe.files).toEqual(['.gitlab-ci.yml', 'ci/jobs.yml']);
    expect(probe.nodeJobs).toEqual([
      'included20',
      'on_node24',
      'on_debian',
      'nodesource24_on_debian',
      'from_template',
      'on_default_image',
      'no_default',
      'path_export',
    ]);
    const violations = violationsOf(probe);
    expect(violations).toHaveLength(9);
    expect(violations).toEqual(
      expect.arrayContaining([
        '.gitlab-ci.yml: include «ci/jobs.yml» не в контексте сборки — в образе CI гейт его не прочтёт',
        expect.stringContaining('.gitlab-ci.yml: джоба on_debian: пакет nodejs дистрибутива без nodesource'),
        expect.stringContaining(
          '.gitlab-ci.yml: джоба on_debian: запускает node на образе «debian:bookworm-slim»',
        ),
        expect.stringContaining(
          '.gitlab-ci.yml: джоба on_default_image: запускает pnpm на образе «registry.example.com/${ID}/ci-toolkit:1.0.2»',
        ),
        expect.stringContaining(
          '.gitlab-ci.yml: джоба no_default: запускает node на образе раннера по умолчанию',
        ),
        expect.stringContaining('.gitlab-ci.yml: path_export.script[0]: PATH переопределён'),
        '.gitlab-ci.yml: .node20.image: node:20-alpine: Node 20 < 24',
        '.gitlab-ci.yml: included20.image: node:20-alpine: Node 20 < 24',
        '.gitlab-ci.yml: nodesource20.before_script[0]: nodesource: Node 20 < 24',
      ]),
    );
  });

  it('CI: include не из репозитория и маска — отказ, а не пропуск', () => {
    expect(
      localIncludes(
        [
          'ci/a.yml',
          { local: '/ci/b.yml', rules: [] },
          { remote: 'https://example.com/x.yml' },
          { template: 'Auto-DevOps.gitlab-ci.yml' },
          { project: 'group/p', file: 'x.yml' },
          'ci/*.yml',
          'https://example.com/y.yml',
        ],
        'ci',
      ),
    ).toEqual({
      paths: ['ci/a.yml', 'ci/b.yml'],
      problems: [
        expect.stringContaining('"remote"'),
        expect.stringContaining('"template"'),
        expect.stringContaining('"project"'),
        expect.stringContaining('ci/*.yml'),
        expect.stringContaining('https://example.com/y.yml'),
      ],
    });
  });

  /**
   * 0.5.0: частичные записи `@types/node` — по семантике semver с её верхней
   * границей, а не отказ «вне синтаксиса». В наборе — и допустимые, и те,
   * чья верхняя граница выходит за минор пола.
   */
  it('@types/node: ~X.Y.Z, X.Y.x, X.x и ^X — верхняя граница по semver', () => {
    expect(typesNodeProblem('~24.0.0', '24.0.0', 'p')).toBeNull();
    expect(typesNodeProblem('~24.0', '24.0.0', 'p')).toBeNull();
    expect(typesNodeProblem('24.0.x', '24.0.0', 'p')).toBeNull();
    expect(typesNodeProblem('24.0.*', '24.0.0', 'p')).toBeNull();
    expect(typesNodeProblem('24.0', '24.0.0', 'p')).toBeNull();
    expect(typesNodeProblem('~24.11.2', '24.11.0', 'p')).toBeNull();
    // Верхняя граница `~24.19.0` — 24.20.0, нижняя уже новее engines 24.0.
    expect(typesNodeProblem('~24.19.0', '24.0.0', 'p')).toMatch(/«~24\.19\.0» пускает 24\.19\.0/);
    // `~24` и `24.x` — весь мажор: пускают 24.1.0 при engines 24.0.
    expect(typesNodeProblem('~24', '24.0.0', 'p')).toMatch(/пускает 24\.1\.0/);
    expect(typesNodeProblem('24.x', '24.0.0', 'p')).toMatch(/пускает 24\.1\.0/);
    expect(typesNodeProblem('24', '24.0.0', 'p')).toMatch(/пускает 24\.1\.0/);
    expect(typesNodeProblem('^24', '24.0.0', 'p')).toMatch(/пускает 24\.1\.0/);
    expect(typesNodeProblem('~25.0.0', '24.0.0', 'p')).toMatch(/пускает 25\.0\.0/);
    expect(typesNodeProblem('~22.0.0 || 24.0.x', '24.0.0', 'p')).toMatch(/пускает 22\.0\.0/);
  });

  it('образ, собранный CI: путь Dockerfile в -f — в нормальной форме', () => {
    const ci = [
      'docker build -t "$IMAGE_NAME:$VERSION" -f ./Dockerfile .',
      'docker build --tag $WORKER:1 --file=deploy//worker/../worker/Dockerfile .',
      'docker build -t $OTHER:1 -f ./missing/Dockerfile .',
    ].join('\n');
    expect(builtImageVariables(ci, ['Dockerfile', 'deploy/worker/Dockerfile'])).toEqual([
      'IMAGE_NAME',
      'WORKER',
    ]);
  });

  it('COPY --from и mount from= в кавычках — тот же образ', () => {
    const base = 'FROM node:24-bookworm-slim AS runtime\n';
    expect(violationsOf(readDockerfile(`${base}COPY --from="node:20-alpine" /usr/local /usr/local`))).toEqual(
      ['Dockerfile: стадия runtime, COPY из «node:20-alpine»: Node 20 < 24'],
    );
    expect(violationsOf(readDockerfile(`${base}COPY --from='node:24-alpine' /usr/local /usr/local`))).toEqual(
      [],
    );
    expect(
      violationsOf(
        readDockerfile(`${base}RUN --mount=type=bind,from="node:20",target=/n cp -r /n /usr/local`),
      ),
    ).toEqual([expect.stringContaining('RUN из «node:20»: Node 20 < 24')]);
  });

  it('след Node: граница слова с учётом «-»; составные имена Node названы явно', () => {
    const traces = (text: string): string[] => [...text.matchAll(NODE_TRACE)].map(([trace]) => trace);
    expect(
      traces(
        'FROM prom/node-exporter:v1\nCOPY lib-node-compat.so /x\nRUN k8s-node-problem-detector && my_node_x\nRUN node-exporter --x',
      ),
    ).toEqual([]);
    expect(
      traces(
        'RUN apk add nodejs-current npm && node-gyp rebuild\nCOPY pnpm-lock.yaml yarn.lock /x\nRUN /usr/bin/node x && corepack enable && npm-run-all a',
      ),
    ).toEqual(['nodejs-current', 'npm', 'node-gyp', 'pnpm-lock', 'yarn', 'node', 'corepack', 'npm-run-all']);
  });

  /**
   * `!reference` GitLab: загрузчик YAML проекта тег не знает, и конфигурация
   * падала целиком «не разобрано». Ссылка разрешается значением — и джоба,
   * чей node пришёл по ссылке, судится как своя.
   */
  it('CI: !reference разрешается подстановкой; ссылки нет — нарушение', () => {
    const files: Record<string, string> = {
      '.gitlab-ci.yml': [
        'include: [{ local: ci/shared.yml }]',
        '.vars: { variables: { A: "1" } }',
        'on_alpine:',
        '  image: alpine:3',
        '  variables: !reference [.vars, variables]',
        '  script:',
        '    - !reference [.setup, script]',
        '    - echo done',
        'on_node:',
        '  image: node:24',
        '  script: !reference [',
        '    .setup, script]',
        'broken:',
        '  image: node:24',
        '  script: [!reference [.nowhere, script]]',
      ].join('\n'),
      'ci/shared.yml': '.setup:\n  script: [corepack enable, pnpm install]\n',
    };
    const probe = readCiConfig('.gitlab-ci.yml', {
      load,
      readText: (path) => files[path] ?? '',
      inContext: () => true,
    });
    expect(probe.jobs).toEqual(['on_alpine', 'on_node', 'broken']);
    expect(probe.nodeJobs).toEqual(['on_alpine', 'on_node']);
    expect(violationsOf(probe)).toEqual([
      '.gitlab-ci.yml: !reference [.nowhere, script] не найден — подставленное значение не прочитать',
      expect.stringContaining('джоба on_alpine: запускает corepack, pnpm на образе «alpine:3»'),
    ]);
  });
});
