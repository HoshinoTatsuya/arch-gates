import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { failureText } from '../errors/failure-text';
import { podSpecsOf } from '../platform/pod-specs-of';
import type { ArchConfig } from '../types/arch-config.type';
import type { PodRequirement } from '../types/pod-requirement.type';

/**
 * Platform requirements (`PodRequirement`) on EACH pod of a release — including
 * hooks, jobs, CronJobs, init containers and sidecars. The input is rendered
 * manifests (`helm template … > rendered.yaml`, a multi-document YAML):
 * a Helm template is not YAML, and it can be judged only after rendering. A document
 * that is not parsed is a violation (`{{` in the text means "not rendered").
 */
export function evaluatePodRequirements(
  config: ArchConfig,
  options: {
    readonly manifests: readonly string[];
    readonly loadYaml: (text: string) => unknown;
    readonly require?: readonly PodRequirement[];
  },
): { readonly pods: readonly string[]; readonly violations: readonly string[] } {
  const required = new Set<PodRequirement>(
    options.require ?? ['seccomp', 'runAsNonRoot', 'noPrivilegeEscalation', 'dropAll', 'resources'],
  );
  const pods: string[] = [];
  const violations: string[] = [];
  const get = (node: unknown, ...path: string[]): unknown => {
    let current = node;
    for (const key of path) {
      current =
        typeof current === 'object' && current !== null
          ? (current as Record<string, unknown>)[key]
          : undefined;
    }
    return current;
  };
  for (const file of options.manifests) {
    let text: string;
    try {
      text = readFileSync(join(config.root, file), 'utf8');
    } catch (error) {
      violations.push(`${file}: not read — ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    if (text.includes('{{')) {
      violations.push(`${file}: the template is not rendered (\`{{\`) — judge the output of helm template`);
      continue;
    }
    text.split(/^---\s*$/m).forEach((chunk, index) => {
      let document: unknown;
      try {
        document = options.loadYaml(chunk);
      } catch (error) {
        violations.push(`${file}#${index}: not parsed — ${failureText(error)}`);
        return;
      }
      for (const { label, spec } of podSpecsOf(document)) {
        const at = `${file}: ${label}`;
        pods.push(at);
        const containers = ['initContainers', 'containers', 'ephemeralContainers'].flatMap((key) => {
          const list = spec[key];
          return Array.isArray(list)
            ? list.map((container) => ({
                name: `${key === 'containers' ? '' : `${key}:`}${String(get(container, 'name') ?? '?')}`,
                container,
              }))
            : [];
        });
        if (containers.length === 0) {
          violations.push(`${at}: no containers — the pod is not parsed`);
          continue;
        }
        const podSeccomp = get(spec, 'securityContext', 'seccompProfile', 'type');
        const podNonRoot = get(spec, 'securityContext', 'runAsNonRoot');
        for (const { name, container } of containers) {
          const security = get(container, 'securityContext');
          const where = `${at} › ${name}`;
          if (required.has('seccomp')) {
            const type = get(security, 'seccompProfile', 'type') ?? podSeccomp;
            if (type !== 'RuntimeDefault' && type !== 'Localhost') {
              violations.push(
                `${where}: seccompProfile is not RuntimeDefault/Localhost on either the pod or the container (${String(type)})`,
              );
            }
          }
          if (required.has('runAsNonRoot')) {
            const own = get(security, 'runAsNonRoot');
            if (own === false || (own !== true && podNonRoot !== true)) {
              violations.push(`${where}: runAsNonRoot is not true`);
            }
          }
          if (required.has('noPrivilegeEscalation') && get(security, 'allowPrivilegeEscalation') !== false) {
            violations.push(`${where}: allowPrivilegeEscalation is not false`);
          }
          if (required.has('dropAll')) {
            const drop = get(security, 'capabilities', 'drop');
            if (!Array.isArray(drop) || !drop.includes('ALL')) {
              violations.push(`${where}: capabilities.drop without ALL`);
            }
          }
          if (required.has('resources')) {
            for (const path of [
              ['requests', 'cpu'],
              ['requests', 'memory'],
              ['limits', 'memory'],
            ]) {
              if (get(container, 'resources', ...path) === undefined) {
                violations.push(`${where}: no resources.${path.join('.')}`);
              }
            }
          }
        }
      }
    });
  }
  return { pods, violations };
}
