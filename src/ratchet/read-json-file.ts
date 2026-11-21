import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { ArchConfig } from '../types/arch-config.type';

/**
 * JSON-файл проекта (allowlist, baseline). Файла нет — значение по умолчанию
 * ТОЛЬКО если оно передано: allowlist, путь к которому указан с опечаткой, не
 * должен тихо стать пустым и пропустить всё как «нарушений ноль».
 */
export function readJsonFile<T>(config: ArchConfig, relativePath: string, fallback?: T): T {
  const path = join(config.root, relativePath);
  if (!existsSync(path)) {
    if (fallback !== undefined) {
      return fallback;
    }
    throw new Error(`нет файла ${relativePath} под ${config.root}`);
  }
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch (error) {
    // Без пути «Unexpected token } in JSON» не говорит, какой из allowlist'ов сломан.
    throw new Error(
      `${relativePath}: JSON не разобран — ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
