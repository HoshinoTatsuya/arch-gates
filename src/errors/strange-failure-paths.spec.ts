import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

import { loadTypescript } from '../ast/load-typescript';
import { evaluateBlockingMigrations } from '../migrations/evaluate-blocking-migrations';
import { evaluateDestructiveMigrations } from '../migrations/evaluate-destructive-migrations';
import { evaluateAlertRules } from '../rules/evaluate-alert-rules';
import { evaluateEnvInArtifacts } from '../rules/evaluate-env-in-artifacts';
import { evaluatePodRequirements } from '../rules/evaluate-pod-requirements';
import { readNodeVersionFloor } from '../rules/read-node-version-floor';
import { checkGateControl } from '../self-check/check-gate-control';
import { fixtureProject } from '../testing/fixture-project';

const { load } = createRequire(__filename)('js-yaml') as { load: (text: string) => unknown };

/**
 * Значения, на которых `String()` бросает TypeError (и `error.message`
 * бросает у ошибки с бросающим геттером), — и текст, который о них обязан
 * дойти до отчёта гейта. Строка-исходник — для фикстурного модуля, который
 * бросает такое значение из чужого кода (drizzle-orm проекта).
 */
const STRANGE = [
  ['без прототипа', 'Object.create(null)', '[object Object]'],
  [
    'без прототипа с message',
    "Object.assign(Object.create(null), { message: 'журнал недоступен' })",
    'журнал недоступен',
  ],
  ['с бросающим toString', "({ toString() { throw new Error('toString'); } })", '[object Object]'],
  [
    'с бросающим Symbol.toPrimitive',
    "({ [Symbol.toPrimitive]() { throw new Error('toPrimitive'); } })",
    '[object Object]',
  ],
  [
    'Error с бросающим геттером message',
    "Object.defineProperty(new Error('x'), 'message', { get() { throw new Error('getter'); } })",
    '[object Error]',
  ],
] as const;

/** Значение из исходника — тем же вычислением, что и в фикстурном модуле. */
const make = (source: string): unknown => new Function(`return ${source};`)();

/** Загрузчик YAML пользователя, который на заданном тексте бросает странное значение. */
const throwingOn =
  (marker: string, source: string) =>
  (text: string): unknown => {
    if (text.includes(marker)) {
      throw make(source);
    }
    return load(text);
  };

describe('отказ, у которого String() бросает, доходит до отчёта гейта текстом', () => {
  it.each(STRANGE)('readNodeVersionFloor: loadYaml compose бросил значение %s', (_label, source, text) => {
    const project = fixtureProject({
      '.dockerignore': '',
      'docker-compose.yml': '# сломан\nservices: {}\n',
      '.github/workflows/ci.yml': '# сломан\njobs: {}\n',
      '.circleci/config.yml': '# сломан\njobs: {}\n',
    });
    try {
      const report = readNodeVersionFloor(
        { root: project.root },
        { loadYaml: throwingOn('# сломан', source) },
      );
      expect([
        report.violations.compose,
        report.violations.githubActions,
        report.violations.circleci,
      ]).toEqual([
        [`docker-compose.yml: ${text}`],
        [`.github/workflows/ci.yml: не разобран — ${text}`],
        [`.circleci/config.yml: не разобран — ${text}`],
      ]);
    } finally {
      project.cleanup();
    }
  });

  it.each(STRANGE)('evaluateAlertRules: loadYaml бросил значение %s', (_label, source, text) => {
    const project = fixtureProject({
      'rules.yml': '# сломан\ngroups: []\n',
      'src/a.ts': 'export const a = 1;\n',
    });
    try {
      const result = evaluateAlertRules(
        { root: project.root },
        {
          rulesFiles: ['rules.yml'],
          loadYaml: throwingOn('# сломан', source),
          promtool: ['arch-gates-no-such-promtool'],
        },
      );
      expect(result.problems).toContain(`rules.yml: не прочитан — ${text}`);
    } finally {
      project.cleanup();
    }
  });

  it.each(STRANGE)('evaluatePodRequirements: loadYaml бросил значение %s', (_label, source, text) => {
    const project = fixtureProject({ 'rendered.yaml': '# сломан\nkind: Pod\n' });
    try {
      const result = evaluatePodRequirements(
        { root: project.root },
        { manifests: ['rendered.yaml'], loadYaml: throwingOn('# сломан', source) },
      );
      expect(result.violations).toEqual([`rendered.yaml#0: не разобран — ${text}`]);
    } finally {
      project.cleanup();
    }
  });

  it.each(STRANGE)('evaluateEnvInArtifacts: loadYaml бросил значение %s', (_label, source, text) => {
    const project = fixtureProject({
      'env.schema.ts': 'export const ENV = z.object({ DATABASE_URL: z.string() });\ndeclare const z: any;\n',
      'docker-compose.yml': '# сломан\nservices: {}\n',
    });
    try {
      const result = evaluateEnvInArtifacts(
        { root: project.root },
        {
          validator: { file: 'env.schema.ts', symbol: 'ENV' },
          artifacts: [{ path: 'docker-compose.yml', service: 'app' }],
          loadYaml: throwingOn('# сломан', source),
        },
      );
      expect(result.violations).toEqual([`docker-compose.yml: не прочитан — ${text}`]);
    } finally {
      project.cleanup();
    }
  });

  it.each(STRANGE)('checkGateControl: правило бросило значение %s', (_label, source, text) => {
    const result = checkGateControl({ red: { 'a.ts': 'x' }, green: { 'a.ts': 'y' } }, () => {
      throw make(source);
    });
    expect(result.errors).toEqual([
      `запрещённая: оценка упала — ${text}`,
      `разрешённая: оценка упала — ${text}`,
    ]);
  });

  it.each(STRANGE)(
    'evaluateDestructiveMigrations / evaluateBlockingMigrations: drizzle-orm проекта бросил значение %s',
    (_label, source, text) => {
      const project = fixtureProject({
        'migrations/meta/_journal.json': JSON.stringify({ version: '7', dialect: 'postgresql', entries: [] }),
        'node_modules/drizzle-orm/package.json': JSON.stringify({ name: 'drizzle-orm', version: '0.0.0' }),
        'node_modules/drizzle-orm/migrator.js': `exports.readMigrationFiles = () => { throw ${source}; };\n`,
      });
      try {
        const options = {
          migrationsFolder: join(project.root, 'migrations'),
          allowlist: [],
          allowlistPath: 'allowlist.json',
          drizzleFrom: project.root,
        };
        expect([
          evaluateDestructiveMigrations(options).readFailure,
          evaluateBlockingMigrations(options).readFailure,
        ]).toEqual([text, text]);
      } finally {
        project.cleanup();
      }
    },
  );

  it.each(STRANGE)('loadTypescript: загрузка компилятора бросила значение %s', (_label, source, text) => {
    expect(() =>
      loadTypescript(() => {
        throw make(source);
      }),
    ).toThrow(
      `нет компилятора TypeScript с JS API (createSourceFile, createProgram) для разбора исходников: typescript не загружается (${text}); @typescript/typescript6 не загружается (${text})`,
    );
  });

  it('loadTypescript: Error с нестроковым message — его текст, а не TypeError из split', () => {
    expect(() =>
      loadTypescript(() => {
        throw Object.assign(new Error(), { message: 42 });
      }),
    ).toThrow('typescript не загружается (Error: 42)');
  });
});

/** Контроль фикстуры: модуль drizzle-orm проекта действительно грузится и бросает. */
describe('фикстура drizzle-orm проекта', () => {
  it('createRequire от проекта находит поддельный migrator, а не drizzle-orm библиотеки', () => {
    const project = fixtureProject({});
    try {
      mkdirSync(join(project.root, 'node_modules', 'drizzle-orm'), { recursive: true });
      writeFileSync(
        join(project.root, 'node_modules', 'drizzle-orm', 'migrator.js'),
        'exports.marker = 7;\n',
      );
      const migrator = createRequire(join(project.root, 'package.json'))('drizzle-orm/migrator') as {
        marker?: number;
      };
      expect(migrator.marker).toBe(7);
    } finally {
      project.cleanup();
    }
  });
});
