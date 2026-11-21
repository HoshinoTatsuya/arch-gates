import { ts } from '../ast/typescript-api';

import { nodeMajorOf } from './node-major-of';
import type { Pin } from './types/pin.type';
import type { Reading } from './types/reading.type';

/**
 * Dev Containers (`.devcontainer/devcontainer.json`, `.devcontainer.json`):
 * образ (`image`) и фича Node (`ghcr.io/devcontainers/features/node:1` с
 * `version`). JSON с комментариями — разборщиком компилятора TypeScript (тот же
 * JSONC, что у tsconfig). Dockerfile из `build.dockerfile` судится сам, как
 * любой Dockerfile.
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
        `${path}: не разобран — ${parsed.error === undefined ? 'не объект' : ts.flattenDiagnosticMessageText(parsed.error.messageText, '\n')}`,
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
        problems.push(`${path}: фича ${feature} с version «${String(version)}» — версию не определить`);
      } else {
        pins.push({ at: `${path}: ${feature}`, major });
      }
    }
  }
  return { pins, problems };
}
