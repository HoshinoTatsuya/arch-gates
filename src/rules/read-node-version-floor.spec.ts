import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

import { fixtureProject } from '../testing/fixture-project';
import { type NodeVersionFloorOptions, readNodeVersionFloor } from './read-node-version-floor';

const { load } = createRequire(__filename)('js-yaml') as {
  load: (text: string) => unknown;
};

/** Исправный репозиторий: каждый вид закрепления — на 24. */
const CLEAN: Readonly<Record<string, string>> = {
  '.dockerignore':
    '*\n!Dockerfile\n!package.json\n!pnpm-workspace.yaml\n!.nvmrc\n!docker-compose.yml\n!.gitlab-ci.yml\n',
  Dockerfile: 'FROM node:24-bookworm-slim AS builder\nRUN pnpm install\nFROM builder AS runtime\n',
  'package.json': JSON.stringify({
    name: 'p',
    engines: { node: '>=24.0.0' },
    devEngines: { runtime: { name: 'node', version: '>=24.0.0', onFail: 'error' } },
  }),
  'pnpm-workspace.yaml': 'engineStrict: true\n',
  '.nvmrc': '24\n',
  'docker-compose.yml': 'services:\n  app:\n    image: node:24-alpine\n  db:\n    image: postgres:17\n',
  '.gitlab-ci.yml': 'build:\n  image: node:24\n  script: [pnpm run build]\n',
};

const withProject = <T>(
  files: Readonly<Record<string, string>>,
  options: Partial<NodeVersionFloorOptions>,
  check: (report: ReturnType<typeof readNodeVersionFloor>) => T,
  git = false,
): T => {
  const project = fixtureProject(files);
  try {
    if (git) {
      execFileSync('git', ['init', '-q'], { cwd: project.root });
    }
    return check(readNodeVersionFloor({ root: project.root }, { loadYaml: load, ...options }));
  } finally {
    project.cleanup();
  }
};

const ALL_CLEAN = {
  dockerfiles: [],
  nodeFreeDockerfiles: [],
  manifests: [],
  versionFiles: [],
  ci: [],
  compose: [],
  workspaces: [],
  outsideContext: [],
  githubActions: [],
  mise: [],
  kubernetes: [],
  serverless: [],
  circleci: [],
  jenkins: [],
  devcontainer: [],
  requiredPinKinds: [],
};

describe('readNodeVersionFloor', () => {
  it('исправный репозиторий: нарушений нет, выборка по видам найдена', () => {
    withProject(CLEAN, {}, (report) => {
      expect(report.violations).toEqual(ALL_CLEAN);
      // Контроль выборки: «нарушений нет» не значит «файлов не нашли».
      expect(report.pinFiles).toHaveLength(6);
      expect(report.rootDockerfile?.stages).toEqual(['builder', 'runtime']);
      expect(report.ci[0]?.nodeJobs).toEqual(['build']);
      expect(report.compose[0]?.seen).toBe(2);
      expect(report.pinFilesOf('workspace')).toEqual(['pnpm-workspace.yaml']);
    });
  });

  it('Node ниже пола — нарушение своего вида в каждом артефакте', () => {
    withProject(
      {
        ...CLEAN,
        Dockerfile: 'FROM node:22-bookworm-slim AS builder\n',
        'package.json': JSON.stringify({
          name: 'p',
          engines: { node: '>=22.0.0' },
          devEngines: { runtime: { name: 'node', version: '>=22.0.0', onFail: 'error' } },
        }),
        'pnpm-workspace.yaml': 'packages: []\n',
        '.nvmrc': '22\n',
        'docker-compose.yml': 'services:\n  app:\n    image: node:22\n',
        '.gitlab-ci.yml': 'build:\n  image: node:22\n  script: [node -v]\n',
      },
      {},
      (report) => {
        expect(report.violations).toEqual({
          ...ALL_CLEAN,
          dockerfiles: [
            'Dockerfile: стадия builder: Node 22',
            'Dockerfile: FROM node:22-bookworm-slim: Node 22 < 24',
          ],
          manifests: ['package.json: engines.node: Node 22 < 24'],
          versionFiles: ['.nvmrc: Node 22 < 24'],
          ci: ['.gitlab-ci.yml: build.image: node:22: Node 22 < 24'],
          compose: ['docker-compose.yml: services.app.image: node:22: Node 22 < 24'],
          workspaces: ['pnpm-workspace.yaml: engineStrict не true (undefined)'],
        });
      },
    );
  });

  it('пол — параметр: тот же репозиторий ниже пола 26', () => {
    withProject(CLEAN, { floor: 26 }, (report) => {
      expect(report.violations.versionFiles).toEqual(['.nvmrc: Node 24 < 26']);
    });
  });

  it('Dockerfile без Node: след Node — нарушение, запись о несуществующем файле — тоже', () => {
    withProject(
      {
        ...CLEAN,
        '.dockerignore': `${CLEAN['.dockerignore']}!db\n`,
        'db/postgres.Dockerfile':
          'FROM postgres:17\n# npm в комментарии не в счёт\nRUN apt-get install -y python3\n',
        'db/tools.Dockerfile': 'FROM postgres:17\nRUN npm install -g x\n',
      },
      {
        nodeFreeDockerfiles: {
          'db/postgres.Dockerfile': 'Postgres для db-спек',
          'db/tools.Dockerfile': 'Postgres с утилитами',
          'db/gone.Dockerfile': 'удалён',
        },
      },
      (report) => {
        expect(report.violations.dockerfiles).toEqual([]);
        expect(report.violations.nodeFreeDockerfiles).toEqual([
          expect.stringContaining('db/tools.Dockerfile: след Node в инструкциях — «npm»'),
          'db/gone.Dockerfile: записан как Dockerfile без Node, но такого файла нет — запись устарела',
        ]);
      },
    );
  });

  it('файл закрепления вне контекста сборки — нарушение (docker-context), а в режиме repository — нет', () => {
    const files = { ...CLEAN, '.tool-versions': 'nodejs 24.11.0\n' };
    withProject(
      files,
      {},
      (report) => {
        expect(report.violations.outsideContext).toEqual(['.tool-versions']);
      },
      true,
    );
    withProject(
      files,
      { contextSource: 'repository' },
      (report) => {
        expect(report.violations.outsideContext).toEqual([]);
        expect(report.contextFiles).toContain('.tool-versions');
      },
      true,
    );
  });

  it('образ из переменной: отказ, кроме собранного CI из Dockerfile репозитория (опция)', () => {
    const files = {
      ...CLEAN,
      'docker-compose.yml': 'services:\n  factory:\n    image: ${IMAGE_NAME}@${IMAGE_DIGEST}\n',
      '.gitlab-ci.yml':
        'build:\n  image: docker:27\n  script: [\'docker build -t "$IMAGE_NAME:$VERSION" -f Dockerfile .\']\n',
    };
    withProject(files, {}, (report) => {
      expect(report.violations.compose).toEqual([expect.stringContaining('имя образа — переменная')]);
    });
    withProject(files, { exemptCiBuiltImages: true }, (report) => {
      expect(report.builtVariables).toEqual(['IMAGE_NAME']);
      expect(report.violations.compose).toEqual([]);
    });
    // Контроль: переменная, которой CI ничего не собирает, — по-прежнему отказ.
    withProject(
      { ...files, 'docker-compose.yml': 'services:\n  x:\n    image: ${OTHER}:1\n' },
      { exemptCiBuiltImages: true },
      (report) => {
        expect(report.violations.compose).toEqual([expect.stringContaining('имя образа — переменная')]);
      },
    );
  });

  /**
   * Vendored-клиент со своей политикой Node (ArchConfig.excludeDirs) не
   * судится, если правило передаёт его в skipDirs; без этого — судится.
   * Фикстура несёт оба случая: ниже пола файл есть, вопрос только в пропуске.
   */
  it('skipDirs: каталог исключён — его манифест ниже пола не судится; не исключён — нарушение', () => {
    const files = {
      ...CLEAN,
      '.dockerignore': `${CLEAN['.dockerignore']}!src/package/client/package.json\n`,
      'src/package/client/package.json': JSON.stringify({ name: 'c', engines: { node: '>=20.0.0' } }),
    };
    withProject(files, { skipDirs: ['src/package/client'] }, (report) => {
      expect(report.violations.manifests).toEqual([]);
      expect(report.pinFiles).not.toContain('src/package/client/package.json');
    });
    withProject(files, {}, (report) => {
      expect(report.violations.manifests.join('\n')).toContain('src/package/client/package.json');
    });
  });

  /**
   * То, что пропускал прежний упрощённый разбор правила (внешний аудит
   * 13.11.2026): типы Node новее пола в манифесте
   * и в lock-файле.
   */
  it('@types/node новее пола (манифест и lock-файл) — нарушение', () => {
    const files = {
      ...CLEAN,
      '.dockerignore': `${CLEAN['.dockerignore']}!pnpm-lock.yaml\n`,
      'package.json': JSON.stringify({
        name: 'p',
        engines: { node: '>=24.0.0' },
        devEngines: { runtime: { name: 'node', version: '>=24.0.0', onFail: 'error' } },
        devDependencies: { '@types/node': '^25.9.9' },
      }),
      'pnpm-lock.yaml':
        "lockfileVersion: '9.0'\npackages:\n  '@types/node@25.9.9':\n    resolution: {integrity: sha512-x}\n",
    };
    withProject(files, {}, (report) => {
      expect(report.violations.manifests.join('\n')).toContain('@types/node «^25.9.9»');
      expect(report.violations.manifests.join('\n')).toContain('@types/node@25.9.9');
    });
  });

  /**
   * Пакет воркспейса: lock-файл один, в корне. Прежде — «рядом нет
   * pnpm-lock.yaml» на исправном пакете. Ищется вверх до корня; версии
   * @types/node из него судятся по engines пакета.
   */
  it('пакет воркспейса: pnpm-lock.yaml ищется вверх до корня', () => {
    const pkg = (types: string): string =>
      JSON.stringify({
        name: 'a',
        engines: { node: '>=24.0.0' },
        devEngines: { runtime: { name: 'node', version: '>=24.0.0', onFail: 'error' } },
        devDependencies: { '@types/node': types },
      });
    const lock = (version: string): string =>
      `lockfileVersion: '9.0'\npackages:\n  '@types/node@${version}':\n    resolution: {integrity: sha512-x}\n`;
    const files = {
      ...CLEAN,
      '.dockerignore': `${CLEAN['.dockerignore']}!pnpm-lock.yaml\n!packages\n`,
      'packages/a/package.json': pkg('24.0.15'),
      'pnpm-lock.yaml': lock('24.0.15'),
    };
    withProject(files, {}, (report) => {
      expect(report.violations.manifests).toEqual([]);
      expect(report.manifests.typesLocked).toBe(1);
    });
    withProject({ ...files, 'pnpm-lock.yaml': lock('25.9.9') }, {}, (report) => {
      expect(report.violations.manifests).toEqual([
        'pnpm-lock.yaml: @types/node@25.9.9 новее нижней границы engines.node packages/a/package.json (24.0.0)',
      ]);
    });
    // Ближайший выигрывает: свой lock-файл пакета — его, а не корневой.
    withProject(
      { ...files, 'pnpm-lock.yaml': lock('25.9.9'), 'packages/a/pnpm-lock.yaml': lock('24.0.15') },
      {},
      (report) => {
        expect(report.violations.manifests).toEqual([]);
      },
    );
    // Контроль: lock-файла нет нигде — нарушение, а не пропуск.
    const { 'pnpm-lock.yaml': _gone, ...withoutLock } = files;
    withProject(withoutLock, {}, (report) => {
      expect(report.violations.manifests).toEqual([
        expect.stringContaining('packages/a/package.json: ни рядом, ни выше нет pnpm-lock.yaml'),
      ]);
    });
  });

  describe('0.8.0: GitHub Actions, mise, Kubernetes, volta, без .dockerignore, обязательные виды', () => {
    const NO_IGNORE = Object.fromEntries(Object.entries(CLEAN).filter(([path]) => path !== '.dockerignore'));

    it('GitHub Actions: setup-node и образ контейнера ниже пола — нарушения; неопределимая версия — тоже', () => {
      withProject(
        {
          ...NO_IGNORE,
          '.github/workflows/ci.yml': [
            'jobs:',
            '  a:',
            '    runs-on: ubuntu-latest',
            '    container: { image: "node:20-alpine" }',
            '    steps:',
            '      - uses: actions/setup-node@v4',
            "        with: { node-version: '18' }",
            '      - uses: actions/setup-node@v4',
            "        with: { node-version: 'lts/*' }",
            '      - uses: actions/setup-node@v4',
            '        with: { node-version-file: .nvmrc }',
            '      - uses: actions/setup-node@v4',
            "        with: { node-version: '24.x' }",
          ].join('\n'),
        },
        {},
        (report) => {
          expect(report.pinFilesOf('github-actions')).toEqual(['.github/workflows/ci.yml']);
          expect(report.violations.githubActions).toEqual([
            expect.stringContaining('lts/*'),
            '.github/workflows/ci.yml: node:20-alpine: Node 20 < 24',
            '.github/workflows/ci.yml: actions/setup-node: Node 18 < 24',
          ]);
        },
        true,
      );
    });

    it('mise и volta ниже пола — нарушения своих видов', () => {
      withProject(
        {
          ...NO_IGNORE,
          'mise.toml': '[env]\nnode = "x"\n[tools]\nnode = "20"\n',
          'package.json': JSON.stringify({
            name: 'p',
            engines: { node: '>=24.0.0' },
            volta: { node: '18.20.0' },
          }),
        },
        {},
        (report) => {
          expect(report.violations.mise).toEqual(['mise.toml: tools.node: Node 20 < 24']);
          expect(report.violations.manifests).toContain('package.json: volta.node: Node 18 < 24');
        },
        true,
      );
    });

    it('Kubernetes и Helm: образ node: ниже пола — нарушение; образ из значения — не закрепление', () => {
      withProject(
        {
          ...NO_IGNORE,
          'charts/app/templates/deploy.yaml':
            'spec:\n  containers:\n    - image: "node:18-alpine"\n    - image: {{ .Values.image }}\n',
          'deploy/k8s/job.yaml': 'image: docker.io/library/node:24\n',
        },
        {},
        (report) => {
          expect(report.violations.kubernetes).toEqual([
            'charts/app/templates/deploy.yaml: node:18-alpine: Node 18 < 24',
          ]);
        },
        true,
      );
    });

    /**
     * Аудит 15.11.2026: среды функций без образа, CircleCI, Jenkins и Dev
     * Containers гейт не читал вовсе, а манифест кластера вне каталогов-
     * соглашений не узнавал. Каждый вид — ниже пола, на полу и «не определить».
     */
    it('serverless, SAM, Terraform, CircleCI, Jenkins, devcontainer, манифест по содержимому', () => {
      withProject(
        {
          ...NO_IGNORE,
          'serverless.yml': 'provider:\n  runtime: nodejs18.x\nfunctions:\n  a:\n    runtime: nodejs24.x\n',
          'template.yaml':
            'Transform: AWS::Serverless-2016-10-31\nGlobals:\n  Function:\n    Runtime: nodejs20.x\nResources:\n  F:\n    Properties:\n      Runtime: !Ref NodeRuntime\n',
          'infra/lambda.tf':
            'resource "aws_lambda_function" "f" {\n  runtime = "nodejs16.x"\n}\nx = { runtime = "${var.runtime}" }\n',
          '.circleci/config.yml':
            'jobs:\n  t:\n    docker:\n      - image: cimg/node:20.11\n    steps:\n      - node/install:\n          node-version: lts\n',
          Jenkinsfile:
            "pipeline {\n  agent { docker { image 'node:18-alpine' } }\n  tools { nodejs 'NodeJS 24' }\n  stages { stage('x') { steps { nodejs('default') { sh 'npm t' } } } }\n}\n",
          '.devcontainer/devcontainer.json':
            '// комментарий\n{ "image": "mcr.microsoft.com/devcontainers/javascript-node:1-20-bookworm",\n  "features": { "ghcr.io/devcontainers/features/node:1": { "version": "24" } } }\n',
          'deploy/app.yaml': 'apiVersion: batch/v1\nkind: Job\nspec:\n  containers:\n    - image: node:18\n',
          'deploy/values.yaml': 'image: node:18\n',
        },
        {},
        (report) => {
          expect(report.pinFilesOf('serverless')).toEqual([
            'infra/lambda.tf',
            'serverless.yml',
            'template.yaml',
          ]);
          expect(report.violations.serverless).toEqual([
            'infra/lambda.tf: среда задана подстановкой «${var.runtime}» — версию Node не определить',
            'infra/lambda.tf: runtime nodejs16.x: Node 16 < 24',
            'serverless.yml: runtime nodejs18.x: Node 18 < 24',
            'template.yaml: runtime nodejs20.x: Node 20 < 24',
          ]);
          expect(report.violations.circleci).toEqual([
            '.circleci/config.yml: node-version «lts» — версию не определить (нужен мажор числом)',
            '.circleci/config.yml: cimg/node:20.11: Node 20 < 24',
          ]);
          expect(report.violations.jenkins).toEqual([
            'Jenkinsfile: инструмент nodejs «default» — мажор Node в метке не назван',
            'Jenkinsfile: node:18-alpine: Node 18 < 24',
          ]);
          expect(report.violations.devcontainer).toEqual([
            '.devcontainer/devcontainer.json: mcr.microsoft.com/devcontainers/javascript-node:1-20-bookworm: Node 20 < 24',
          ]);
          expect(report.violations.kubernetes).toEqual(['deploy/app.yaml: node:18: Node 18 < 24']);
        },
        true,
      );
    });

    it('без .dockerignore в клоне git — читаемо всё из git, outsideContext не судится', () => {
      withProject(
        NO_IGNORE,
        {},
        (report) => {
          expect(report.violations).toEqual(ALL_CLEAN);
        },
        true,
      );
    });

    it('без .dockerignore и вне git — отказ с причиной, а не ENOENT', () => {
      expect(() => withProject(NO_IGNORE, {}, () => undefined, false)).toThrow(
        'перечень файлов взять неоткуда',
      );
    });

    it('requiredPinKinds: вида нет — нарушение; есть — нет', () => {
      withProject(
        NO_IGNORE,
        { requiredPinKinds: ['github-actions', 'dockerfile'] },
        (report) => {
          expect(report.violations.requiredPinKinds).toEqual([
            expect.stringContaining('«github-actions» обязателен'),
          ]);
        },
        true,
      );
    });
  });
});
