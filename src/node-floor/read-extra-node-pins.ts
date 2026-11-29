import { failureText } from '../errors/failure-text';
import { nodeMajorOf } from './node-major-of';
import type { Pin } from './types/pin.type';
import type { Reading } from './types/reading.type';

/** A Node image in a text: `node:24`, `docker.io/library/node:24-alpine`, `"node:22"`. */
const NODE_IMAGE = /image:\s*["']?(?:[\w.-]+(?::\d+)?\/)*node:([^\s"'@]+)/g;
const SETUP_NODE = 'actions/setup-node';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * GitHub Actions: `actions/setup-node` with `node-version` and `node:` images of
 * `container`/`services`. A version the gate cannot determine (`lts/*`,
 * the expression `${{ matrix.node }}`) is a violation: "could not determine" does not
 * mean "not below the floor". `node-version-file` is not judged here — its file
 * is judged as a version file.
 */
export function readGithubActions(
  paths: readonly string[],
  read: (path: string) => string,
  load: (text: string) => unknown,
): Reading {
  const pins: Pin[] = [];
  const problems: string[] = [];
  for (const path of paths) {
    let document: unknown;
    try {
      document = load(read(path));
    } catch (error) {
      problems.push(`${path}: not parsed — ${failureText(error)}`);
      continue;
    }
    const visit = (node: unknown): void => {
      if (Array.isArray(node)) {
        node.forEach(visit);
        return;
      }
      if (!isRecord(node)) {
        return;
      }
      if (typeof node.uses === 'string' && node.uses.startsWith(SETUP_NODE)) {
        const settings = isRecord(node.with) ? node.with : {};
        if (settings['node-version-file'] === undefined) {
          const version = settings['node-version'];
          const major = nodeMajorOf(version);
          if (major === null) {
            problems.push(
              `${path}: ${SETUP_NODE} with node-version "${String(version)}" — the version cannot be determined (a numeric major is needed)`,
            );
          } else {
            pins.push({ at: `${path}: ${SETUP_NODE}`, major });
          }
        }
      }
      for (const key of ['image'] as const) {
        const image = node[key];
        if (typeof image === 'string') {
          const tag = /(?:^|\/)node:([^\s@]+)/.exec(image)?.[1];
          if (tag !== undefined) {
            const major = nodeMajorOf(tag.split('-')[0]);
            if (major === null) {
              problems.push(`${path}: image "${image}" — the Node version cannot be determined from the tag`);
            } else {
              pins.push({ at: `${path}: ${image}`, major });
            }
          }
        }
      }
      for (const value of Object.values(node)) {
        visit(value);
      }
    };
    visit(document);
  }
  return { pins, problems };
}

/** mise: `[tools]` → `node = "24"`. */
export function readMise(paths: readonly string[], read: (path: string) => string): Reading {
  const pins: Pin[] = [];
  const problems: string[] = [];
  for (const path of paths) {
    let section = '';
    for (const line of read(path).split(/\r?\n/)) {
      const header = /^\s*\[([^\]]+)\]/.exec(line);
      if (header) {
        section = (header[1] ?? '').trim();
        continue;
      }
      const tool = /^\s*["']?node["']?\s*=\s*["']?([^"'\s#]+)/.exec(line);
      if (section === 'tools' && tool) {
        const major = nodeMajorOf(tool[1]);
        if (major === null) {
          problems.push(`${path}: node = "${tool[1]}" — the version cannot be determined`);
        } else {
          pins.push({ at: `${path}: tools.node`, major });
        }
      }
    }
  }
  return { pins, problems };
}

/**
 * Kubernetes manifests and Helm charts: the line `image: …node:<tag>`. It is read
 * as text, not as YAML: a Helm template is not YAML. An image from a value
 * (`{{ .Values.image }}`) is not considered a Node pin — it does not show whether
 * it is Node.
 */
export function readKubernetes(paths: readonly string[], read: (path: string) => string): Reading {
  const pins: Pin[] = [];
  const problems: string[] = [];
  for (const path of paths) {
    for (const match of read(path).matchAll(NODE_IMAGE)) {
      const tag = match[1] ?? '';
      const major = nodeMajorOf(tag.split('-')[0]);
      if (major === null) {
        problems.push(`${path}: image node:${tag} — the Node version cannot be determined from the tag`);
      } else {
        pins.push({ at: `${path}: node:${tag}`, major });
      }
    }
  }
  return { pins, problems };
}
