import { failureText } from '../errors/failure-text';
import { nodeMajorOf } from './node-major-of';
import type { Pin } from './types/pin.type';
import type { Reading } from './types/reading.type';

/**
 * CircleCI (`.circleci/config.yml`): образы `docker: - image:` (мажор — как у
 * образов Dockerfile: `cimg/node:24.1`, `node:24`) и параметр `node-version`
 * орба node (`node/install`, `node/test`). Версия, которую не определить
 * (`lts`, `<< parameters.node >>`), — нарушение.
 */
export function readCircleCi(
  paths: readonly string[],
  read: (path: string) => string,
  load: (text: string) => unknown,
  nodeImageMajor: (image: string) => number | undefined,
): Reading {
  const pins: Pin[] = [];
  const problems: string[] = [];
  for (const path of paths) {
    let document: unknown;
    try {
      document = load(read(path));
    } catch (error) {
      problems.push(`${path}: не разобран — ${failureText(error)}`);
      continue;
    }
    const visit = (node: unknown): void => {
      if (Array.isArray(node)) {
        node.forEach(visit);
        return;
      }
      if (typeof node !== 'object' || node === null) {
        return;
      }
      for (const [key, value] of Object.entries(node)) {
        if (key === 'image' && typeof value === 'string') {
          try {
            const major = nodeImageMajor(value);
            if (major !== undefined) {
              pins.push({ at: `${path}: ${value}`, major });
            }
          } catch (error) {
            problems.push(`${path}: ${error instanceof Error ? error.message : String(error)}`);
          }
        } else if (key === 'node-version') {
          const major = nodeMajorOf(value);
          if (major === null) {
            problems.push(
              `${path}: node-version «${String(value)}» — версию не определить (нужен мажор числом)`,
            );
          } else {
            pins.push({ at: `${path}: node-version`, major });
          }
        }
        visit(value);
      }
    };
    visit(document);
  }
  return { pins, problems };
}
