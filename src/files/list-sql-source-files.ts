import type { ArchConfig } from '../types/arch-config.type';
import { listFilesUnderSourceRoots } from './list-files-under-source-roots';

/**
 * Файлы SQL (`.sql`, регистр расширения не важен) под каталогами исходников
 * — с теми же исключениями и той же выборкой (`selection`), что исходники
 * TypeScript (`listSourceFiles`).
 */
export function listSqlSourceFiles(config: ArchConfig): string[] {
  return listFilesUnderSourceRoots(config, (file) => /\.sql$/i.test(file));
}
