import { toPosixRelative } from '../files/to-posix-relative';
import type { ArchConfig } from '../types/arch-config.type';
import { parseTsconfig } from './parse-tsconfig';

/**
 * Файлы, которые компилятор берёт в проверку по конфигурации, — ЧИТАЮТСЯ
 * компилятором, а не повторяются списком путей (дубль разошёлся бы с конфигом).
 * Нечитаемая конфигурация и конфигурация с ошибками разбора — исключение, а не
 * пустая выборка (тот же разбор, что у программы гейтов: `parseTsconfig`).
 */
export function filesOfTsconfig(config: ArchConfig, tsconfig: string): string[] {
  return parseTsconfig(config, tsconfig).fileNames.map((path) => toPosixRelative(config.root, path));
}
