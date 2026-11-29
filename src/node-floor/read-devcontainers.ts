import { ts } from '../ast/typescript-api';

import { nodeMajorOf } from './node-major-of';
import type { Pin } from './types/pin.type';
import type { Reading } from './types/reading.type';

/**
 * Dev Containers (`.devcontainer/devcontainer.json`, `.devcontainer.json`):
 * the image (`image`) and the Node feature (`ghcr.io/devcontainers/features/node:1` with
 * `version`). JSON with comments is parsed by the TypeScript compiler's parser (the same
 * JSONC as for tsconfig). A Dockerfile from `build.dockerfile` is judged on its own, like
 * any Dockerfile.
 */
export function readDevcontainers(
  paths: readonly string[],
  read: (path: string) => string,
  nodeImageMajor: (image: string) => number | undefined,
): Reading {
  const pins: Pin[] = [];
  const problems: string[] = [];
  for (const path of paths) {
    const parsed = ts.parseConfigFileTextToJson(path, read(path));
    if (parsed.error !== undefined || typeof parsed.config !== 'object' || parsed.config === null) {
      problems.push(
        `${path}: not parsed — ${parsed.error === undefined ? 'not an object' : ts.flattenDiagnosticMessageText(parsed.error.messageText, '\n')}`,
      );
      continue;
    }
    const config = parsed.config as { image?: unknown; features?: unknown };
    if (typeof config.image === 'string') {
      try {
        const major = nodeImageMajor(config.image);
        if (major !== undefined) {
          pins.push({ at: `${path}: ${config.image}`, major });
        }
      } catch (error) {
        problems.push(`${path}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    const features = typeof config.features === 'object' && config.features !== null ? config.features : {};
    for (const [feature, settings] of Object.entries(features)) {
      if (!/(?:^|\/)features\/node(?::|$)/.test(feature)) {
        continue;
      }
      const version =
        typeof settings === 'object' && settings !== null
          ? (settings as { version?: unknown }).version
          : settings;
      const major = nodeMajorOf(version);
      if (major === null) {
        problems.push(
          `${path}: feature ${feature} with version "${String(version)}" — the version cannot be determined`,
        );
      } else {
        pins.push({ at: `${path}: ${feature}`, major });
      }
    }
  }
  return { pins, problems };
}
