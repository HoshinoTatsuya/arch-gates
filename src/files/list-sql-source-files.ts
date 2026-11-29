import type { ArchConfig } from '../types/arch-config.type';
import { listFilesUnderSourceRoots } from './list-files-under-source-roots';

/**
 * SQL files (`.sql`, the extension case does not matter) under the source directories,
 * with the same exclusions and the same sample (`selection`) as the sources
 * TypeScript (`listSourceFiles`).
 */
export function listSqlSourceFiles(config: ArchConfig): string[] {
  return listFilesUnderSourceRoots(config, (file) => /\.sql$/i.test(file));
}
