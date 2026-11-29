import type { Pin } from './types/pin.type';
import type { Reading } from './types/reading.type';

/**
 * Jenkinsfile: the agent image (`docker { image 'node:18' }`, `docker.image('node:18')`)
 * and the `nodejs` tool (`tools { nodejs 'node-18' }`, `nodejs('NodeJS 18')`).
 * The tool name is a label from the Jenkins settings: the major is taken from the number in it,
 * a label without a number is a violation (which Node is behind it is not visible from the repository).
 */
export function readJenkinsfiles(
  paths: readonly string[],
  read: (path: string) => string,
  nodeImageMajor: (image: string) => number | undefined,
): Reading {
  const pins: Pin[] = [];
  const problems: string[] = [];
  const IMAGE = /\bimage\s*\(?\s*['"]([^'"]+)['"]/g;
  const TOOL = /\bnodejs\s*\(?\s*(?:nodeJSInstallationName\s*:\s*)?['"]([^'"]+)['"]/g;
  for (const path of paths) {
    const text = read(path);
    for (const match of text.matchAll(IMAGE)) {
      const image = match[1] ?? '';
      try {
        const major = nodeImageMajor(image);
        if (major !== undefined) {
          pins.push({ at: `${path}: ${image}`, major });
        }
      } catch (error) {
        problems.push(`${path}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    for (const match of text.matchAll(TOOL)) {
      const label = match[1] ?? '';
      const major = /(?:^|\D)(\d+)(?:\D|$)/.exec(label)?.[1];
      if (major === undefined) {
        problems.push(`${path}: nodejs tool "${label}" — the Node major is not named in the label`);
      } else {
        pins.push({ at: `${path}: nodejs "${label}"`, major: Number(major) });
      }
    }
  }
  return { pins, problems };
}
