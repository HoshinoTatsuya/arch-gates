import { createRequire } from 'node:module';

import { nodePinFileKindOf } from '../node/node-pin-file-kind-of';
import { minimumNodeVersion } from './minimum-node-version';
import { nodeFloorReaders } from './node-floor-readers';

/**
 * Parsing of Node pins on fixtures — both the allowed and the forbidden.
 */
// js-yaml has no type declarations in the package: through createRequire with an explicit shape.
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
  throw new Error(`${path}: the fixture does not read files`);
});

describe('parsing (control on fixtures: both the allowed and the forbidden)', () => {
  it('the kind of a pin file is by the name that the tool itself understands', () => {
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

  it('a stage without its own nodesource line is judged by its ancestor, a stage with its own image by that image', () => {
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
    expect(probe.problems).toEqual(['Dockerfile: stage runtime: Node 22']);
  });

  it('a nodesource line in a comment pins nothing, including inside a continuation', () => {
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
      expect.stringContaining('distribution nodejs package without nodesource'),
      expect.stringContaining('stage base: Node source not determined'),
    ]);
  });

  it('a major that is not a number and an unparsed FROM are violations, not a skip', () => {
    expect(
      readDockerfile('FROM ubuntu:22.04 AS base\nRUN curl https://deb.nodesource.com/setup_lts.x | bash -')
        .problems,
    ).toEqual([expect.stringContaining('the major is not a number')]);
    expect(readDockerfile('FROM ${BASE_IMAGE} AS base').problems).toEqual([
      expect.stringContaining('FROM line not parsed'),
    ]);
  });

  it('a stage that substitutes Node bypassing its source is a violation (review forms and their neighbours)', () => {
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

    // Control: the base form (own stages in --from, pnpm@, nodesource) is clean.
    expect(probe()).toEqual([]);
    expect(probe('COPY --from=node:20-bullseye-slim /usr/local/bin/node /usr/bin/node')).toEqual([
      expect.stringContaining('path to a node binary "/usr/local/bin/node"'),
      expect.stringContaining('path to a node binary "/usr/bin/node"'),
      'Dockerfile: stage runtime, COPY from "node:20-bullseye-slim": Node 20 < 24',
    ]);
    expect(probe('COPY --from=node:20-alpine /usr/local /usr/local')).toEqual([
      'Dockerfile: stage runtime, COPY from "node:20-alpine": Node 20 < 24',
    ]);
    expect(probe('COPY --from=busybox:1 /bin/sh /bin/sh')).toEqual([
      expect.stringContaining('the external image is not node'),
    ]);
    expect(
      probe('RUN --mount=type=bind,from=node:20,source=/usr/local,target=/n cp -r /n /usr/local'),
    ).toEqual([expect.stringContaining('RUN from "node:20": Node 20 < 24')]);
    expect(probe('RUN npm install -g n && n 20 && hash -r')).toEqual([
      expect.stringContaining('version manager n'),
      expect.stringContaining('npm package node or n'),
    ]);
    expect(probe('RUN . ~/.nvm/nvm.sh && nvm install 20')).toEqual([
      expect.stringContaining('Node version manager ("nvm install")'),
    ]);
    expect(probe('RUN asdf install nodejs 20.1.0')).toEqual([expect.stringContaining('asdf/mise')]);
    expect(probe('ADD https://nodejs.org/dist/v20.1.0/node-v20.1.0-linux-x64.tar.xz /opt/')).toEqual([
      expect.stringContaining('Node archive from nodejs.org'),
    ]);
    expect(probe('RUN ln -sf /opt/n20/bin/node /usr/bin/node')).toEqual([
      expect.stringContaining('path to a node binary "/opt/n20/bin/node"'),
      expect.stringContaining('path to a node binary "/usr/bin/node"'),
    ]);
    expect(probe('ENV PATH=/opt/n20/bin:$PATH')).toEqual([
      expect.stringContaining('PATH is overridden'),
      expect.stringContaining('ENV PATH'),
    ]);
    expect(probe('RUN apt-get install -y nodejs=12.22.9~dfsg-1ubuntu3')).toEqual([
      expect.stringContaining('the nodejs package version is pinned'),
    ]);
    // Control: nodejs after nodesource in an ancestor is Node 24 from nodesource.
    expect(probe('RUN apt-get update && apt-get install -y --no-install-recommends nodejs')).toEqual([]);
    expect(
      violationsOf(readDockerfile('FROM node:24-bookworm-slim\nRUN apt-get install -y git nodejs')),
    ).toEqual([expect.stringContaining('distribution nodejs package without nodesource')]);
  });

  /**
   * External audit 14.11.2026: distribution packages with a major or stream tail
   * (`nodejs-current`, `nodejs22`) install Node of another major and previously went
   * unnoticed; documentation and headers (`nodejs-doc`, `nodejs-dev`) are not Node.
   */
  it.each([
    ['RUN apk add --no-cache nodejs-current', 1],
    ['RUN zypper install -y nodejs22', 1],
    ['RUN apk add nodejs-lts=20.1.0-r0', 1],
    ['RUN apk add --no-cache nodejs-doc nodejs-dev', 0],
  ])('distribution package %s — %i findings', (run, count) => {
    expect(violationsOf(readDockerfile(`FROM node:24-alpine\n${run}`))).toHaveLength(count);
  });

  it('a node image is recognised with a registry and a digest; without a numeric major it is a refusal', () => {
    expect(nodeImageMajor('node:24-bookworm-slim')).toBe(24);
    expect(nodeImageMajor('docker.io/library/node:22.11.0@sha256:ab')).toBe(22);
    expect(nodeImageMajor('localhost:5000/node:20')).toBe(20);
    expect(nodeImageMajor('registry.example.com/${ID}/ci-toolkit:1.0.2')).toBeUndefined();
    expect(nodeImageMajor('docker.elastic.co/beats/filebeat:${V:-9.0.2}')).toBeUndefined();
    expect(nodeImageMajor('redis:7-alpine')).toBeUndefined();
    expect(() => nodeImageMajor('node')).toThrow(/numeric major/);
    expect(() => nodeImageMajor('node:lts-slim')).toThrow(/numeric major/);
    expect(() => nodeImageMajor('${NODE_IMAGE}')).toThrow(/variable/);
    expect(() => nodeImageMajor('${IMAGE:-node:24}')).toThrow(/variable/);
  });

  /**
   * Audit 15.11.2026: images with Node under another name were considered "not node" —
   * a stage on a correctly pinned image got "Node source not
   * determined". The major comes from the name (distroless) or the tag (lambda, cimg,
   * devcontainers).
   */
  it('distroless, lambda, cimg, devcontainers are Node images with their own major', () => {
    expect(nodeImageMajor('gcr.io/distroless/nodejs22-debian12:nonroot')).toBe(22);
    expect(nodeImageMajor('gcr.io/distroless/nodejs24-debian12@sha256:ab')).toBe(24);
    expect(nodeImageMajor('public.ecr.aws/lambda/nodejs:20')).toBe(20);
    expect(nodeImageMajor('amazon/aws-lambda-nodejs:24.2025.01.01')).toBe(24);
    expect(nodeImageMajor('cimg/node:24.11-browsers')).toBe(24);
    expect(nodeImageMajor('mcr.microsoft.com/devcontainers/javascript-node:1-22-bookworm')).toBe(22);
    expect(nodeImageMajor('mcr.microsoft.com/devcontainers/typescript-node:24-bookworm')).toBe(24);
    expect(nodeImageMajor('cgr.dev/chainguard/node:20')).toBe(20);
    expect(() => nodeImageMajor('cgr.dev/chainguard/node:latest')).toThrow(/numeric major/);
    expect(nodeImageMajor('example.org/nodejs22-tools:1')).toBeUndefined();
    expect(violationsOf(readDockerfile('FROM gcr.io/distroless/nodejs24-debian12\nCMD ["x.js"]'))).toEqual(
      [],
    );
    expect(violationsOf(readDockerfile('FROM gcr.io/distroless/nodejs22-debian12\nCMD ["x.js"]'))).toEqual([
      'Dockerfile: stage #1: Node 22',
      'Dockerfile: FROM gcr.io/distroless/nodejs22-debian12: Node 22 < 24',
    ]);
  });

  /** Audit 15.11.2026: `FROM node:${NODE_VERSION}` was always "not parsed". */
  it('FROM with an ARG before the first stage — the default value is substituted; without a value — not parsed', () => {
    expect(violationsOf(readDockerfile('ARG NODE_VERSION=24\nFROM node:${NODE_VERSION}-slim\n'))).toEqual([]);
    expect(violationsOf(readDockerfile('ARG V="22"\nFROM node:$V AS build\n'))).toEqual([
      'Dockerfile: stage build: Node 22',
      'Dockerfile: FROM node:22: Node 22 < 24',
    ]);
    expect(violationsOf(readDockerfile('FROM node:${V:-24}\n'))).toEqual([]);
    expect(violationsOf(readDockerfile('ARG NODE_VERSION\nFROM node:${NODE_VERSION}\n'))).toEqual([
      'Dockerfile:2: FROM line not parsed: "FROM node:${NODE_VERSION}"',
    ]);
    // An ARG after FROM is a stage variable, it does not apply to the FROM of the next stage.
    expect(violationsOf(readDockerfile('FROM node:24\nARG V=18\nFROM node:${V}\n'))).toEqual([
      'Dockerfile:3: FROM line not parsed: "FROM node:${V}"',
    ]);
  });

  /**
   * Audit 15.11.2026: the body lines of `RUN <<EOF` were read as instructions, the first
   * word was lost, and the gate did not see `nvm install 18` in the body.
   */
  it('RUN <<EOF: the body is part of the instruction; a Node substitution in the body is visible, an unclosed body is a refusal', () => {
    expect(
      violationsOf(readDockerfile('FROM node:24\nRUN <<EOF\nset -e\nnvm install 18\nEOF\nCMD ["node"]\n')),
    ).toEqual([expect.stringMatching(/Node version manager/)]);
    expect(
      violationsOf(readDockerfile('FROM node:24\nRUN <<-EOF\n\techo ok\n\tEOF\nRUN echo done\n')),
    ).toEqual([]);
    expect(violationsOf(readDockerfile('FROM node:24\nRUN <<EOF\necho ok\n'))).toEqual([
      expect.stringMatching(/here-document <<EOF is not closed/),
    ]);
  });

  it('devEngines.runtime: exactly one node entry, onFail error, the version as the engines.node string', () => {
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
        'array',
      ),
    ).toEqual([]);
    expect(devEnginesRuntimeProblems({ engines }, 'none')).toEqual([
      expect.stringContaining('none: devEngines.runtime with name "node" — 0'),
    ]);
    expect(
      devEnginesRuntimeProblems(runtime({ name: 'node', version: '>=24.0.0', onFail: 'warn' }), 'warn'),
    ).toEqual([expect.stringContaining('onFail "warn"')]);
    expect(
      devEnginesRuntimeProblems(runtime({ name: 'node', version: '>=22.0.0', onFail: 'error' }), 'version'),
    ).toEqual([expect.stringContaining('differs from engines.node')]);
    expect(
      devEnginesRuntimeProblems(runtime({ name: 'deno', version: '>=24.0.0', onFail: 'error' }), 'not node'),
    ).toEqual([expect.stringContaining('— 0')]);
  });

  it('the engines lower bound is computed, not tried', () => {
    // The probe "22.12.0 is not in it" is green on the second range — there is no minimum.
    expect(minimumNodeVersion('>=24.0.0')).toBe('24.0.0');
    expect(minimumNodeVersion('>=24.0.0 || <1.0.0')).toBe('0.0.0');
    expect(minimumNodeVersion('^20.19.0 || >=22.12.0')).toBe('20.19.0');
    expect(minimumNodeVersion('>23.99.99')).toBe('23.99.100');
    expect(minimumNodeVersion('>=24.0.0 <24.0.0')).toBeUndefined();
    // Since node-guard 0.2.0 partial entries are legal: the minimum comes from the expanded entry
    // (the source text has no X.Y.Z numbers, and the answer would be "no version").
    expect(minimumNodeVersion('>=24')).toBe('24.0.0');
    expect(minimumNodeVersion('24.x || >=26')).toBe('24.0.0');
    expect(minimumNodeVersion('^24.11')).toBe('24.11.0');
    expect(() => minimumNodeVersion('latest')).toThrow();
    expect(enginesMajor('{"engines":{"node":">=24.0.0"}}', 'probe')).toBe(24);
    expect(() => enginesMajor('{"name":"x"}', 'probe')).toThrow(/is not set/);
  });

  it('@types/node is the Node of the engines lower bound: the floor major, the minor not newer', () => {
    expect(typesNodeProblem('24.0.15', '24.0.0', 'p')).toBeNull();
    expect(typesNodeProblem('>=24.0.0 <24.1.0', '24.0.0', 'p')).toBeNull();
    expect(typesNodeProblem('24.19.3', '24.19.0', 'p')).toBeNull();
    // `^` admits the following minors too — newer than the engines bound.
    expect(typesNodeProblem('^24.19.0', '24.19.0', 'p')).toMatch(/admits 24\.20\.0/);
    // The review form: types 24.19 (API @since 24.14) with engines >=24.0.0.
    expect(typesNodeProblem('^24.19.0', '24.0.0', 'p')).toMatch(/admits 24\.19\.0/);
    expect(typesNodeProblem('24.1.0', '24.0.0', 'p')).toMatch(/admits 24\.1\.0/);
    expect(typesNodeProblem('^25.6.0', '24.0.0', 'p')).toMatch(/admits 25\.6\.0/);
    expect(typesNodeProblem('25.9.1', '24.0.0', 'p')).toMatch(/admits 25\.9\.1/);
    expect(typesNodeProblem('>=24.0.0', '24.0.0', 'p')).toMatch(/admits 24\.1\.0/);
    expect(typesNodeProblem('24.0.1 || ^26.0.0', '24.0.0', 'p')).toMatch(/admits 26\.0\.0/);
    expect(typesNodeProblem('^22.0.0', '24.0.0', 'p')).toMatch(/admits 22\.0\.0/);
    // An incomplete entry with an operator is parsed since node-guard 0.2.0 — and `>=24`
    // admits types newer than the floor; an unparsable one is still "outside the syntax".
    expect(typesNodeProblem('>=24', '24.0.0', 'p')).toMatch(/admits 24\.1\.0/);
    // The parser's own wording belongs to node-guard: assert the gate's prefix of a parse refusal.
    expect(typesNodeProblem('latest', '24.0.0', 'p')).toMatch(/^p: @types\/node "latest": \S/);
    expect(
      lockedTypesNode(
        "packages:\n\n  '@types/node@24.19.0':\n    x\n  '@types/node@25.9.1':\n    y\nsnapshots:\n\n  '@types/node@24.19.0':\n    z\n",
      ),
    ).toEqual(['24.19.0', '25.9.1']);
  });

  it('a workspace without engineStrict: true is a violation', () => {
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
      'b: engineStrict is not true (false)',
      'c: engineStrict is not true (undefined)',
      'd: engineStrict is not true (undefined)',
    ]);
  });

  it('a version file is only a version number; .tool-versions has nodejs/node lines', () => {
    expect(versionFileMajors('24\n', '.nvmrc')).toEqual([24]);
    expect(versionFileMajors('v24.11.0', '.node-version')).toEqual([24]);
    expect(() => versionFileMajors('lts/*', '.nvmrc')).toThrow(/not a version number/);
    expect(versionFileMajors('python 3.12.1\nnodejs 20.11.0 24.11.0 # fallback\n', '.tool-versions')).toEqual(
      [20, 24],
    );
    expect(versionFileMajors('node 24\n', 'a/.tool-versions')).toEqual([24]);
    expect(versionFileMajors('python 3.12.1\n', '.tool-versions')).toEqual([]);
    expect(() => versionFileMajors('nodejs lts\n', '.tool-versions')).toThrow(/not a version number/);
  });

  it('CI: a job image, a service, a node image in a script and an image from a variable', () => {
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
      expect.stringContaining('untagged.image: "node": node image without a numeric major'),
      expect.stringContaining('variable.image: "$NODE_IMAGE": the image name is a variable'),
      'ci: service.services[0]: node:20: Node 20 < 24',
      'ci: script.script[0]: docker.io/library/node:22-slim: Node 22 < 24',
    ]);
  });

  it('CI: a job that runs node must have a determinable Node (review forms and their neighbours)', () => {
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
          throw new Error(`${path}: no file`);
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
        '.gitlab-ci.yml: include "ci/jobs.yml" is not in the build context — the gate cannot read it in the CI image',
        expect.stringContaining(
          '.gitlab-ci.yml: job on_debian: distribution nodejs package without nodesource',
        ),
        expect.stringContaining(
          '.gitlab-ci.yml: job on_debian: runs node on the image "debian:bookworm-slim"',
        ),
        expect.stringContaining(
          '.gitlab-ci.yml: job on_default_image: runs pnpm on the image "registry.example.com/${ID}/ci-toolkit:1.0.2"',
        ),
        expect.stringContaining(
          '.gitlab-ci.yml: job no_default: runs node on the image of the default runner',
        ),
        expect.stringContaining('.gitlab-ci.yml: path_export.script[0]: PATH is overridden'),
        '.gitlab-ci.yml: .node20.image: node:20-alpine: Node 20 < 24',
        '.gitlab-ci.yml: included20.image: node:20-alpine: Node 20 < 24',
        '.gitlab-ci.yml: nodesource20.before_script[0]: nodesource: Node 20 < 24',
      ]),
    );
  });

  it('CI: an include not from the repository and a mask are a refusal, not a skip', () => {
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
   * 0.5.0: partial entries of `@types/node` follow semver semantics with its upper
   * bound, not an "outside the syntax" refusal. The set has both allowed entries and those
   * whose upper bound goes beyond the floor minor.
   */
  it('@types/node: ~X.Y.Z, X.Y.x, X.x and ^X — the upper bound by semver', () => {
    expect(typesNodeProblem('~24.0.0', '24.0.0', 'p')).toBeNull();
    expect(typesNodeProblem('~24.0', '24.0.0', 'p')).toBeNull();
    expect(typesNodeProblem('24.0.x', '24.0.0', 'p')).toBeNull();
    expect(typesNodeProblem('24.0.*', '24.0.0', 'p')).toBeNull();
    expect(typesNodeProblem('24.0', '24.0.0', 'p')).toBeNull();
    expect(typesNodeProblem('~24.11.2', '24.11.0', 'p')).toBeNull();
    // The upper bound of `~24.19.0` is 24.20.0, the lower one is already newer than engines 24.0.
    expect(typesNodeProblem('~24.19.0', '24.0.0', 'p')).toMatch(/"~24\.19\.0" admits 24\.19\.0/);
    // `~24` and `24.x` are the whole major: they admit 24.1.0 with engines 24.0.
    expect(typesNodeProblem('~24', '24.0.0', 'p')).toMatch(/admits 24\.1\.0/);
    expect(typesNodeProblem('24.x', '24.0.0', 'p')).toMatch(/admits 24\.1\.0/);
    expect(typesNodeProblem('24', '24.0.0', 'p')).toMatch(/admits 24\.1\.0/);
    expect(typesNodeProblem('^24', '24.0.0', 'p')).toMatch(/admits 24\.1\.0/);
    expect(typesNodeProblem('~25.0.0', '24.0.0', 'p')).toMatch(/admits 25\.0\.0/);
    expect(typesNodeProblem('~22.0.0 || 24.0.x', '24.0.0', 'p')).toMatch(/admits 22\.0\.0/);
  });

  it('an image built by CI: the Dockerfile path in -f is in normal form', () => {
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

  it('COPY --from and mount from= in quotes are the same image', () => {
    const base = 'FROM node:24-bookworm-slim AS runtime\n';
    expect(violationsOf(readDockerfile(`${base}COPY --from="node:20-alpine" /usr/local /usr/local`))).toEqual(
      ['Dockerfile: stage runtime, COPY from "node:20-alpine": Node 20 < 24'],
    );
    expect(violationsOf(readDockerfile(`${base}COPY --from='node:24-alpine' /usr/local /usr/local`))).toEqual(
      [],
    );
    expect(
      violationsOf(
        readDockerfile(`${base}RUN --mount=type=bind,from="node:20",target=/n cp -r /n /usr/local`),
      ),
    ).toEqual([expect.stringContaining('RUN from "node:20": Node 20 < 24')]);
  });

  it('a trace of Node: the word boundary takes "-" into account; compound Node names are named explicitly', () => {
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
   * GitLab `!reference`: the project's YAML loader does not know the tag, and the configuration
   * failed as a whole as "not parsed". The link is resolved by its value — and a job
   * whose node came through the link is judged as its own.
   */
  it('CI: !reference is resolved by substitution; a missing link is a violation', () => {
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
      '.gitlab-ci.yml: !reference [.nowhere, script] not found — the substituted value cannot be read',
      expect.stringContaining('job on_alpine: runs corepack, pnpm on the image "alpine:3"'),
    ]);
  });
});
