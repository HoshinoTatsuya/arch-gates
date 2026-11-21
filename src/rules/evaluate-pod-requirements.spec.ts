import { createRequire } from 'node:module';

import { fixtureProject } from '../testing/fixture-project';
import { evaluatePodRequirements } from './evaluate-pod-requirements';

const { load } = createRequire(__filename)('js-yaml') as { load: (text: string) => unknown };

const SECURE = {
  allowPrivilegeEscalation: false,
  capabilities: { drop: ['ALL'] },
};
const RESOURCES = { requests: { cpu: '10m', memory: '64Mi' }, limits: { memory: '64Mi' } };

/**
 * Урок «находка называет главный под, а падает хук»: каждый под релиза —
 * Deployment, хук Helm (Job), CronJob, init-контейнер и сайдкар. seccomp
 * засчитывается у пода ИЛИ у каждого контейнера: мутация «снять у пода»
 * оставит манифест валидным, если контейнеры его объявили.
 */
describe('evaluatePodRequirements', () => {
  const pod = (extra: Record<string, unknown> = {}) => ({
    securityContext: { runAsNonRoot: true, seccompProfile: { type: 'RuntimeDefault' } },
    containers: [{ name: 'app', securityContext: SECURE, resources: RESOURCES }],
    ...extra,
  });
  const documents = [
    { kind: 'Deployment', metadata: { name: 'app' }, spec: { template: { spec: pod() } } },
    {
      kind: 'Job',
      metadata: { name: 'migrate', annotations: { 'helm.sh/hook': 'pre-upgrade' } },
      spec: { template: { spec: { containers: [{ name: 'migrate', resources: RESOURCES }] } } },
    },
    {
      kind: 'CronJob',
      metadata: { name: 'nightly' },
      spec: {
        jobTemplate: {
          spec: {
            template: {
              spec: pod({
                securityContext: { runAsNonRoot: true },
                initContainers: [
                  {
                    name: 'wait',
                    securityContext: { ...SECURE, seccompProfile: { type: 'RuntimeDefault' } },
                    resources: RESOURCES,
                  },
                ],
              }),
            },
          },
        },
      },
    },
    { kind: 'Service', metadata: { name: 'svc' }, spec: {} },
  ];
  const project = fixtureProject({
    'rendered.yaml': documents.map((document) => JSON.stringify(document)).join('\n---\n'),
    'template.yaml': 'kind: Pod\nspec: {{ .Values.spec }}\n',
  });
  afterAll(() => project.cleanup());

  it('каждый под: хук и контейнер CronJob без seccomp — нарушения по месту; Service — не под', () => {
    const result = evaluatePodRequirements(
      { root: project.root },
      { manifests: ['rendered.yaml'], loadYaml: load },
    );
    expect(result.pods).toEqual([
      'rendered.yaml: Deployment/app',
      'rendered.yaml: Job/migrate (хук pre-upgrade)',
      'rendered.yaml: CronJob/nightly',
    ]);
    expect(result.violations).toEqual([
      'rendered.yaml: Job/migrate (хук pre-upgrade) › migrate: seccompProfile не RuntimeDefault/Localhost ни у пода, ни у контейнера (undefined)',
      'rendered.yaml: Job/migrate (хук pre-upgrade) › migrate: runAsNonRoot не true',
      'rendered.yaml: Job/migrate (хук pre-upgrade) › migrate: allowPrivilegeEscalation не false',
      'rendered.yaml: Job/migrate (хук pre-upgrade) › migrate: capabilities.drop без ALL',
      'rendered.yaml: CronJob/nightly › app: seccompProfile не RuntimeDefault/Localhost ни у пода, ни у контейнера (undefined)',
    ]);
  });

  it('выбор требований; неотрендеренный шаблон — нарушение, а не пропуск', () => {
    const result = evaluatePodRequirements(
      { root: project.root },
      { manifests: ['rendered.yaml', 'template.yaml'], loadYaml: load, require: ['resources'] },
    );
    expect(result.violations).toEqual([
      'template.yaml: шаблон не отрендерен (`{{`) — судится вывод helm template',
    ]);
  });
});
