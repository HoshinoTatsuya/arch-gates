import type { commonReaders } from './common-readers';
import type { Pin } from './types/pin.type';
import type { Reading } from './types/reading.type';

/** Parsing of Node pins: version files. Part of `nodeFloorReaders`. */
export function versionFileReaders(
  read: (path: string) => string,
  { describeError }: Pick<ReturnType<typeof commonReaders>, 'describeError'>,
) {
  /**
   * Majors of a version file: `.nvmrc`/`.node-version` — `24`, `v24`, `24.11`,
   * `v24.11.0`; `.tool-versions` — lines `nodejs|node <version>…` (asdf, mise).
   * Anything else is a refusal (lts/*, node, system).
   */
  const versionFileMajors = (text: string, path: string): number[] => {
    const majorOf = (version: string): number => {
      const major = /^v?(\d+)(?:\.\d+){0,2}$/.exec(version.trim())?.[1];
      if (major === undefined) {
        throw new Error(`${path}: "${version.trim()}" is not a version number (lts/*, node and the like)`);
      }
      return Number(major);
    };
    if (!path.endsWith('.tool-versions')) {
      return [majorOf(text)];
    }
    return text
      .split('\n')
      .map((line) => line.replace(/#.*$/, '').trim().split(/\s+/))
      .filter(([tool]) => tool === 'nodejs' || tool === 'node')
      .flatMap(([, ...versions]) => versions.map(majorOf));
  };

  const readVersionFiles = (paths: string[]): Reading => {
    const pins: Pin[] = [];
    const problems: string[] = [];
    for (const path of paths) {
      try {
        for (const major of versionFileMajors(read(path), path)) {
          pins.push({ at: path, major });
        }
      } catch (error) {
        problems.push(describeError(error));
      }
    }

    return { pins, problems };
  };

  return { versionFileMajors, readVersionFiles };
}
