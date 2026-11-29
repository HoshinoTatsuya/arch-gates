import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { ArchConfig } from '../types/arch-config.type';

/**
 * A JSON file of the project (allowlist, baseline). If the file is absent, the default value is used
 * ONLY if one is passed: an allowlist whose path is written with a typo must not
 * silently become empty and let everything through as "zero violations".
 */
export function readJsonFile<T>(config: ArchConfig, relativePath: string, fallback?: T): T {
  const path = join(config.root, relativePath);
  if (!existsSync(path)) {
    if (fallback !== undefined) {
      return fallback;
    }
    throw new Error(`no file ${relativePath} under ${config.root}`);
  }
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch (error) {
    // Without the path "Unexpected token } in JSON" does not say which of the allowlists is broken.
    throw new Error(
      `${relativePath}: JSON not parsed — ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
