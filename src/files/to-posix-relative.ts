import { relative, sep } from 'node:path';

/** A path relative to the root with `/`: one form of allowlist keys on any OS. */
export const toPosixRelative = (root: string, path: string): string =>
  relative(root, path).split(sep).join('/');
