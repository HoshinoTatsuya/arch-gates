import { createRequire } from 'node:module';

import { fixtureProject } from '../testing/fixture-project';
import { evaluateEnvInArtifacts } from './evaluate-env-in-artifacts';

const { load } = createRequire(__filename)('js-yaml') as { load: (text: string) => unknown };

/** The lesson "a production gate in the code, and the operator has nowhere to set the variable": the list comes from the validator. */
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

  it('required ones are the schema keys without optional/default; a gap in an artifact is a violation per place', () => {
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
      'docker-compose.yml › worker: no REDIS_URL — required by the validator src/config/env.schema.ts#ENV',
      'charts/app/templates/deployment.yaml: no REDIS_URL — required by the validator src/config/env.schema.ts#ENV',
    ]);
  });

  it('an array of strings is a validator too; no constant and no service are a refusal with a reason', () => {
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
      expect.stringMatching(/env\.schema\.ts#NONE: .*no constant NONE$/),
      'docker-compose.yml: not read — docker-compose.yml: no service ghost',
    ]);
  });
});
