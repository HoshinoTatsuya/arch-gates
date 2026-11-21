import { createRequire } from 'node:module';

import { fixtureProject } from '../testing/fixture-project';
import { evaluateEnvInArtifacts } from './evaluate-env-in-artifacts';

const { load } = createRequire(__filename)('js-yaml') as { load: (text: string) => unknown };

/** Урок «прод-гейт в коде, а задать переменную оператору негде»: список — из валидатора. */
describe('evaluateEnvInArtifacts', () => {
  const project = fixtureProject({
    'src/config/env.schema.ts': [
      'export const ENV = z.object({',
      '  DATABASE_URL: z.string().url(),',
      '  REDIS_URL: z.string(),',
      "  LOG_LEVEL: z.string().default('info'),",
      '  SENTRY_DSN: z.string().optional(),',
      '}).strict();',
      "export const LIST = ['DATABASE_URL', 'REDIS_URL'] as const;",
      'declare const z: any;',
    ].join('\n'),
    'docker-compose.yml': [
      'services:',
      '  app:',
      '    environment:',
      '      DATABASE_URL: postgres://x',
      '    env_file: [app.env]',
      '  worker:',
      '    environment: ["DATABASE_URL=postgres://x"]',
    ].join('\n'),
    'app.env': 'REDIS_URL=redis://x\n',
    '.env.example': 'DATABASE_URL=\nexport REDIS_URL=\n',
    Dockerfile: 'FROM node:24\nENV DATABASE_URL=x REDIS_URL=y\n',
    'charts/app/templates/deployment.yaml': 'env:\n  - name: DATABASE_URL\n    value: {{ .Values.db }}\n',
  });
  afterAll(() => project.cleanup());
  const validator = { file: 'src/config/env.schema.ts', symbol: 'ENV' };

  it('обязательные — ключи схемы без optional/default; пропуск в артефакте — нарушение по месту', () => {
    const result = evaluateEnvInArtifacts(
      { root: project.root },
      {
        validator,
        loadYaml: load,
        artifacts: [
          { path: 'docker-compose.yml', service: 'app' },
          { path: 'docker-compose.yml', service: 'worker' },
          '.env.example',
          'Dockerfile',
          'charts/app/templates/deployment.yaml',
        ],
      },
    );
    expect(result.required).toEqual(['DATABASE_URL', 'REDIS_URL']);
    expect(result.violations).toEqual([
      'docker-compose.yml › worker: нет REDIS_URL — обязательна валидатором src/config/env.schema.ts#ENV',
      'charts/app/templates/deployment.yaml: нет REDIS_URL — обязательна валидатором src/config/env.schema.ts#ENV',
    ]);
  });

  it('массив строк — тоже валидатор; константы нет и сервиса нет — отказ с причиной', () => {
    expect(
      evaluateEnvInArtifacts(
        { root: project.root },
        { validator: { ...validator, symbol: 'LIST' }, loadYaml: load, artifacts: ['.env.example'] },
      ).violations,
    ).toEqual([]);
    expect(
      evaluateEnvInArtifacts(
        { root: project.root },
        {
          validator: { ...validator, symbol: 'NONE' },
          loadYaml: load,
          artifacts: [{ path: 'docker-compose.yml', service: 'ghost' }],
        },
      ).violations,
    ).toEqual([
      expect.stringMatching(/env\.schema\.ts#NONE: .*константы NONE нет$/),
      'docker-compose.yml: не прочитан — docker-compose.yml: сервиса ghost нет',
    ]);
  });
});
