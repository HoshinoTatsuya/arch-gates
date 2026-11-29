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
 * The lesson "the finding names the main pod, but the hook fails": each pod of a release —
 * a Deployment, a Helm hook (Job), a CronJob, an init container and a sidecar. seccomp
 * counts on the pod OR on each container: the mutation "remove it from the pod"
 * leaves the manifest valid if the containers declared it.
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

  it('each pod: a hook and a CronJob container without seccomp are violations per place; a Service is not a pod', () => {
    const result = evaluatePodRequirements(
      { root: project.root },
      { manifests: ['rendered.yaml'], loadYaml: load },
    );
    expect(result.pods).toEqual([
      'rendered.yaml: Deployment/app',
      'rendered.yaml: Job/migrate (hook pre-upgrade)',
      'rendered.yaml: CronJob/nightly',
    ]);
    expect(result.violations).toEqual([
      'rendered.yaml: Job/migrate (hook pre-upgrade) › migrate: seccompProfile is not RuntimeDefault/Localhost on either the pod or the container (undefined)',
      'rendered.yaml: Job/migrate (hook pre-upgrade) › migrate: runAsNonRoot is not true',
      'rendered.yaml: Job/migrate (hook pre-upgrade) › migrate: allowPrivilegeEscalation is not false',
      'rendered.yaml: Job/migrate (hook pre-upgrade) › migrate: capabilities.drop without ALL',
      'rendered.yaml: CronJob/nightly › app: seccompProfile is not RuntimeDefault/Localhost on either the pod or the container (undefined)',
    ]);
  });

  it('the choice of requirements; an unrendered template is a violation, not a skip', () => {
    const result = evaluatePodRequirements(
      { root: project.root },
      { manifests: ['rendered.yaml', 'template.yaml'], loadYaml: load, require: ['resources'] },
    );
    expect(result.violations).toEqual([
      'template.yaml: the template is not rendered (`{{`) — judge the output of helm template',
    ]);
  });
});
