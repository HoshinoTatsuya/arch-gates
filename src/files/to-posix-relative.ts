import { relative, sep } from 'node:path';

/** Путь относительно корня через `/` — одна форма ключей allowlist на любой ОС. */
export const toPosixRelative = (root: string, path: string): string =>
  relative(root, path).split(sep).join('/');
