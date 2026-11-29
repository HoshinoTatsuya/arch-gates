import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/**
 * Names of environment variables that a delivery artifact sets for the process:
 *  - compose: `services.<service>.environment` (a map or a list `A=1`/`A`) and
 *    the `env_file` files (relative to the compose file directory). Without `service`: all services;
 *  - an `.env` file: `NAME=` at the start of a line (`export NAME=` too);
 *  - Dockerfile: `ENV NAME=…` / `ENV NAME value`;
 *  - a Kubernetes manifest, a Helm template or values (as text: a template is not YAML):
 *    `- name: NAME`, `NAME:` as a key, `NAME=`.
 * An `.env` in the compose directory is read only by the `${…}` interpolation of compose itself: the
 * variable reaches the container only if it is in `environment`/`env_file`.
 */
export function envNamesOfArtifact(
  root: string,
  artifact: { readonly path: string; readonly service?: string },
  loadYaml: (text: string) => unknown,
): Set<string> {
  const text = readFileSync(join(root, artifact.path), 'utf8');
  const name = artifact.path.slice(artifact.path.lastIndexOf('/') + 1);
  const names = new Set<string>();
  const fromEnvFile = (body: string): void => {
    for (const match of body.matchAll(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/gm)) {
      names.add(match[1] ?? '');
    }
  };
  if (/^(?:docker-)?compose(?:[.-].+)?\.ya?ml$/.test(name)) {
    const document = loadYaml(text) as { services?: Record<string, unknown> } | null;
    const services = Object.entries(document?.services ?? {}).filter(
      ([service]) => artifact.service === undefined || service === artifact.service,
    );
    if (services.length === 0) {
      throw new Error(`${artifact.path}: no service ${artifact.service ?? '(any)'}`);
    }
    for (const [, raw] of services) {
      const service = (raw ?? {}) as { environment?: unknown; env_file?: unknown };
      if (Array.isArray(service.environment)) {
        for (const entry of service.environment) {
          names.add(String(entry).split('=')[0] ?? '');
        }
      } else if (typeof service.environment === 'object' && service.environment !== null) {
        for (const key of Object.keys(service.environment)) {
          names.add(key);
        }
      }
      const envFiles = Array.isArray(service.env_file)
        ? service.env_file
        : service.env_file === undefined
          ? []
          : [service.env_file];
      for (const entry of envFiles) {
        const path = typeof entry === 'string' ? entry : String((entry as { path?: unknown }).path ?? '');
        const full = join(root, dirname(artifact.path), path);
        if (existsSync(full)) {
          fromEnvFile(readFileSync(full, 'utf8'));
        }
      }
    }
    return names;
  }
  if (/^\.env(?:\..+)?$|\.env$/.test(name)) {
    fromEnvFile(text);
    return names;
  }
  if (/^(?:Dockerfile|Containerfile)(?:\..+)?$|\.Dockerfile$/.test(name)) {
    for (const match of text.matchAll(/^\s*ENV\s+(.+)$/gim)) {
      const body = match[1] ?? '';
      for (const assignment of body.matchAll(/([A-Za-z_][A-Za-z0-9_]*)=/g)) {
        names.add(assignment[1] ?? '');
      }
      const legacy = /^([A-Za-z_][A-Za-z0-9_]*)\s+[^=]/.exec(body);
      if (legacy?.[1] !== undefined && !body.includes('=')) {
        names.add(legacy[1]);
      }
    }
    return names;
  }
  for (const match of text.matchAll(/(?:^|\s)-?\s*name:\s*["']?([A-Za-z_][A-Za-z0-9_]*)["']?\s*$/gm)) {
    names.add(match[1] ?? '');
  }
  for (const match of text.matchAll(/^\s*["']?([A-Z_][A-Z0-9_]*)["']?\s*[:=]/gm)) {
    names.add(match[1] ?? '');
  }
  return names;
}
