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
 * Values on which `String()` throws TypeError (and `error.message`
 * throws for an error with a throwing getter), and the text about them that must
 * reach the gate report. The source string is for a fixture module that
 * throws such a value from foreign code (the project's drizzle-orm).
 */
const STRANGE = [
  ['without a prototype', 'Object.create(null)', '[object Object]'],
  [
    'without a prototype, with message',
    "Object.assign(Object.create(null), { message: 'journal unavailable' })",
    'journal unavailable',
  ],
  ['with a throwing toString', "({ toString() { throw new Error('toString'); } })", '[object Object]'],
  [
    'with a throwing Symbol.toPrimitive',
    "({ [Symbol.toPrimitive]() { throw new Error('toPrimitive'); } })",
    '[object Object]',
  ],
  [
    'Error with a throwing message getter',
    "Object.defineProperty(new Error('x'), 'message', { get() { throw new Error('getter'); } })",
    '[object Error]',
  ],
] as const;

/** A value from the source, by the same evaluation as in the fixture module. */
const make = (source: string): unknown => new Function(`return ${source};`)();

/** The user's YAML loader, which throws a strange value on the given text. */
const throwingOn =
  (marker: string, source: string) =>
  (text: string): unknown => {
    if (text.includes(marker)) {
      throw make(source);
    }
    return load(text);
  };

describe('a failure whose String() throws reaches the gate report as text', () => {
  it.each(STRANGE)('readNodeVersionFloor: compose loadYaml threw the value %s', (_label, source, text) => {
    const project = fixtureProject({
      '.dockerignore': '',
      'docker-compose.yml': '# broken\nservices: {}\n',
      '.github/workflows/ci.yml': '# broken\njobs: {}\n',
      '.circleci/config.yml': '# broken\njobs: {}\n',
    });
    try {
      const report = readNodeVersionFloor(
        { root: project.root },
        { loadYaml: throwingOn('# broken', source) },
      );
      expect([
        report.violations.compose,
        report.violations.githubActions,
        report.violations.circleci,
      ]).toEqual([
        [`docker-compose.yml: ${text}`],
        [`.github/workflows/ci.yml: not parsed — ${text}`],
        [`.circleci/config.yml: not parsed — ${text}`],
      ]);
    } finally {
      project.cleanup();
    }
  });

  it.each(STRANGE)('evaluateAlertRules: loadYaml threw the value %s', (_label, source, text) => {
    const project = fixtureProject({
      'rules.yml': '# broken\ngroups: []\n',
      'src/a.ts': 'export const a = 1;\n',
    });
    try {
      const result = evaluateAlertRules(
        { root: project.root },
        {
          rulesFiles: ['rules.yml'],
          loadYaml: throwingOn('# broken', source),
          promtool: ['arch-gates-no-such-promtool'],
        },
      );
      expect(result.problems).toContain(`rules.yml: not read — ${text}`);
    } finally {
      project.cleanup();
    }
  });

  it.each(STRANGE)('evaluatePodRequirements: loadYaml threw the value %s', (_label, source, text) => {
    const project = fixtureProject({ 'rendered.yaml': '# broken\nkind: Pod\n' });
    try {
      const result = evaluatePodRequirements(
        { root: project.root },
        { manifests: ['rendered.yaml'], loadYaml: throwingOn('# broken', source) },
      );
      expect(result.violations).toEqual([`rendered.yaml#0: not parsed — ${text}`]);
    } finally {
      project.cleanup();
    }
  });

  it.each(STRANGE)('evaluateEnvInArtifacts: loadYaml threw the value %s', (_label, source, text) => {
    const project = fixtureProject({
      'env.schema.ts': 'export const ENV = z.object({ DATABASE_URL: z.string() });\ndeclare const z: any;\n',
      'docker-compose.yml': '# broken\nservices: {}\n',
    });
    try {
      const result = evaluateEnvInArtifacts(
        { root: project.root },
        {
          validator: { file: 'env.schema.ts', symbol: 'ENV' },
          artifacts: [{ path: 'docker-compose.yml', service: 'app' }],
          loadYaml: throwingOn('# broken', source),
        },
      );
      expect(result.violations).toEqual([`docker-compose.yml: not read — ${text}`]);
    } finally {
      project.cleanup();
    }
  });

  it.each(STRANGE)('checkGateControl: the rule threw the value %s', (_label, source, text) => {
    const result = checkGateControl({ red: { 'a.ts': 'x' }, green: { 'a.ts': 'y' } }, () => {
      throw make(source);
    });
    expect(result.errors).toEqual([
      `forbidden: evaluation failed — ${text}`,
      `allowed: evaluation failed — ${text}`,
    ]);
  });

  it.each(STRANGE)(
    'evaluateDestructiveMigrations / evaluateBlockingMigrations: the project drizzle-orm threw the value %s',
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

  it.each(STRANGE)('loadTypescript: loading the compiler threw the value %s', (_label, source, text) => {
    expect(() =>
      loadTypescript(() => {
        throw make(source);
      }),
    ).toThrow(
      `no TypeScript compiler with the JS API (createSourceFile, createProgram) to parse sources: typescript does not load (${text}); @typescript/typescript6 does not load (${text})`,
    );
  });

  it('loadTypescript: an Error with a non-string message gives its text, not a TypeError from split', () => {
    expect(() =>
      loadTypescript(() => {
        throw Object.assign(new Error(), { message: 42 });
      }),
    ).toThrow('typescript does not load (Error: 42)');
  });
});

/** Fixture control: the project drizzle-orm module really loads and throws. */
describe('the project drizzle-orm fixture', () => {
  it('createRequire from the project finds the fake migrator, not the library drizzle-orm', () => {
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
