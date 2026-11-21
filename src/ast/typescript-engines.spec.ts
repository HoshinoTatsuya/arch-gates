import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

import type * as Internals from '../internals';
import { GATE_CONTROLS } from '../self-check/gate-controls.constant';
import { fixtureProject } from '../testing/fixture-project';
import { gateControlJudges } from '../testing/gate-control-judges';

const { load } = createRequire(__filename)('js-yaml') as { load: (text: string) => unknown };

const ROOT = resolve(__dirname, '..', '..');

/**
 * Главный вход `typescript` 7.x — ровно это (lib/version.cjs 7.0.2): JS API
 * компилятора в нём нет, оно ушло в `typescript/unstable/*`.
 */
const TYPESCRIPT_7_ENTRY = Object.freeze({ version: '7.0.2', versionMajorMinor: '7.0' });

/**
 * Дополнительные фикстуры для разборов, которых нет в `GATE_CONTROLS`: потолок
 * воркеров в JS-конфигурации jest (с комментарием, где та же строка — не
 * значение), devcontainer с комментариями (JSONC), валидатор окружения и
 * константы из выражений.
 */
const EXTRA_FIXTURE: Readonly<Record<string, string>> = {
  'package.json': JSON.stringify({ scripts: { test: 'jest' } }),
  'jest.config.js':
    "// было maxWorkers: 2\nmodule.exports = { maxWorkers: '100%', projects: [{ maxWorkers: 2 }] };\n",
  '.devcontainer/devcontainer.json':
    '{\n  // образ\n  "image": "node:22-bookworm",\n  "features": { "ghcr.io/devcontainers/features/node:1": { "version": "20" } },\n}\n',
  'src/env.ts':
    "import { z } from 'zod';\nexport const ENV = z.object({ A: z.string(), B: z.string().optional(), C: z.number().default(1) });\n",
  'src/timing.spec.ts': [
    "import { performance as perf } from 'node:perf_hooks';",
    'const at = Date.now();',
    'const mark = perf.now();',
    'const started = process.hrtime.bigint();',
    'export const tookDate = Date.now() - at;',
    'export const tookPerf = perf.now() - mark;',
    'export const tookHr = process.hrtime.bigint() - started;',
    'export const deadline = Date.now() + 1_000;',
    '',
  ].join('\n'),
  'src/limits.ts':
    'const MINUTE = 60_000;\nexport const LIMITS = { lock: 3 * MINUTE + 1, task: -(2 * MINUTE) } as const;\n',
};

/**
 * Всё, что пакет находит компилятором: контрольные проекты каждого правила,
 * контрольный пример ошибок по типам, разбор КАЖДОГО исходника самого пакета
 * (сущности, замеры часов, сессионное состояние, метрики), ошибки по типам и
 * подавления проверки типов на дереве пакета, разборы дополнительной фикстуры.
 * Движок спрашивается последним: на пакете, который компилятор не загрузил,
 * отказ виден на первом же разборе.
 */
const judgeAll = (api: typeof Internals): Record<string, unknown> => {
  const judges = gateControlJudges(api, load);
  const controls = Object.fromEntries(
    Object.entries(GATE_CONTROLS).map(([name, control]) => {
      const judge = judges[name];
      return [name, judge === undefined ? 'нет судьи' : api.checkGateControl(control, judge)];
    }),
  );
  const config = { root: ROOT, ratchetFormatter: 'none' as const };
  const files = api.listSourceFiles(config);
  const parsed = files.map((file) => [file, api.parseSourceFile(config, file)] as const);
  const perFile = <T>(find: (source: Internals.ParsedSource) => T): Record<string, T> =>
    Object.fromEntries(parsed.map(([file, source]) => [file, find(source)]));
  const handBuilt = api.evaluateHandBuiltErrors(config, {}, { tsconfig: 'tsconfig.build.json' });
  const extra = fixtureProject(EXTRA_FIXTURE);
  try {
    const extraConfig = { root: extra.root, ratchetFormatter: 'none' as const };
    const read = (path: string): string => readFileSync(join(extra.root, path), 'utf8');
    return {
      controls,
      handBuiltControl: api.checkHandBuiltErrorControl(
        config,
        'src/__engine_control__.ts',
        'tsconfig.build.json',
      ),
      declarations: perFile(api.listTopLevelDeclarations),
      wallClock: perFile(api.findWallClockIntervals),
      clockAliases: perFile((source) => Object.fromEntries(api.collectClockAliases(source))),
      sessions: perFile(api.findSessionSettings),
      metrics: perFile(api.findDeclaredMetrics),
      handBuilt: {
        ...handBuilt,
        actual: Object.fromEntries(
          [...handBuilt.actual].map(([file, sites]) => [file, Object.fromEntries(sites)]),
        ),
      },
      suppressions: api.evaluateTypeCheckSuppressions(config, ['tsconfig.json', 'tsconfig.build.json']),
      tsconfigFiles: api.filesOfTsconfig(config, 'tsconfig.build.json'),
      jestConfig: api.evaluateTestsRunInGroups(extraConfig, { hooks: [] }),
      devcontainer: api.readDevcontainers(['.devcontainer/devcontainer.json'], read, (image) =>
        Number(/^node:(\d+)/.exec(image)?.[1]),
      ),
      timing: api.findWallClockIntervals(api.parseSourceFile(extraConfig, 'src/timing.spec.ts')),
      requiredEnv: api.requiredEnvOf(api.parseSourceFile(extraConfig, 'src/env.ts'), 'ENV'),
      constants: ['LIMITS.lock', 'LIMITS.task', 'MINUTE'].map((name) =>
        api.evaluateConstant(api.parseSourceFile(extraConfig, 'src/limits.ts'), 'src/limits.ts', name),
      ),
      engine: api.typescriptEngine(),
    };
  } finally {
    extra.cleanup();
  }
};

/**
 * Пакет, загруженный заново (свой реестр модулей), и всё, что он нашёл. Для
 * `typescript-7` главный вход `typescript` подменён входом TypeScript 7 на
 * ВСЁ время оценки: компилятор загружается лениво, при первом разборе, и после
 * снятия подмены пакет взял бы компилятор проекта — сравнение стало бы
 * сравнением движка с самим собой (поэтому движок и утверждается).
 */
const judgeWith = (typescript: 'project' | 'typescript-7'): Record<string, unknown> => {
  let result: Record<string, unknown> | undefined;
  jest.isolateModules(() => {
    if (typescript === 'typescript-7') {
      jest.doMock('typescript', () => TYPESCRIPT_7_ENTRY);
    }
    try {
      result = judgeAll(require('../internals') as typeof Internals);
    } finally {
      jest.dontMock('typescript');
    }
  });
  if (result === undefined) {
    throw new Error('оценка не выполнилась');
  }
  return result;
};

describe('движок TypeScript: одинаковые находки на любом компиляторе', () => {
  it('TypeScript проекта (5.9) и TypeScript 7 (через @typescript/typescript6) — те же находки у каждого правила', () => {
    const { engine: latestEngine, ...latest } = judgeWith('typescript-7');
    const { engine: projectEngine, ...project } = judgeWith('project');
    expect([projectEngine, latestEngine]).toEqual([
      { module: 'typescript', version: '5.9.3' },
      { module: '@typescript/typescript6', version: '6.0.3' },
    ]);
    expect(latest).toEqual(project);

    // Выборка не выродилась: сравнивались находки, а не два пустых ответа.
    const controls = project.controls as Record<string, { red: string[]; green: string[]; errors: string[] }>;
    expect(Object.keys(controls).length).toBeGreaterThanOrEqual(11);
    for (const [name, verdict] of Object.entries(controls)) {
      expect([name, verdict.errors, verdict.red.length > 0, verdict.green]).toEqual([name, [], true, []]);
    }
    expect(project.handBuiltControl).toEqual({
      diagnostics: [],
      sites: expect.objectContaining({ 'Forms.direct': 1, 'default.failure': 1 }),
    });
    const declarations = Object.values(project.declarations as Record<string, string[]>).flat();
    expect(declarations.length).toBeGreaterThan(250);
    expect(Object.keys((project.handBuilt as { actual: object }).actual).length).toBeGreaterThan(20);
    expect(Object.values(project.sessions as Record<string, unknown[]>).flat().length).toBeGreaterThan(0);
    expect((project.timing as { line: number }[]).map(({ line }) => line)).toEqual([5, 6, 7]);
    expect(project.requiredEnv).toEqual(['A']);
    expect(project.constants).toEqual([{ value: 180_001 }, { value: -120_000 }, { value: 60_000 }]);
    expect((project.devcontainer as { pins: unknown[] }).pins.length).toBe(2);
    expect((project.jestConfig as { violations: string[] }).violations.length).toBeGreaterThan(0);
  }, 300_000);
});
