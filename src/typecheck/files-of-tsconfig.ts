import { toPosixRelative } from '../files/to-posix-relative';
import type { ArchConfig } from '../types/arch-config.type';
import { parseTsconfig } from './parse-tsconfig';

/**
 * The files that the compiler takes into checking by the configuration are READ by the
 * compiler, not repeated as a list of paths (a duplicate would drift from the config).
 * An unreadable configuration and a configuration with parse errors are an exception, not
 * an empty sample (the same parser as the gate program's: `parseTsconfig`).
 */
export function filesOfTsconfig(config: ArchConfig, tsconfig: string): string[] {
  return parseTsconfig(config, tsconfig).fileNames.map((path) => toPosixRelative(config.root, path));
}
