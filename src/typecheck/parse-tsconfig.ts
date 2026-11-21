import { join } from 'node:path';

import { ts } from '../ast/typescript-api';

import type { ArchConfig } from '../types/arch-config.type';
import type { ParsedTsconfig } from '../types/parsed-tsconfig.type';

/**
 * Разбор tsconfig компилятором — один на все гейты: конфигурация с ошибками
 * (опечатка в опции, пустая выборка `No inputs were found`, битый `extends`) —
 * отказ с текстом ошибок. Прежде выборка проверки типов ошибки разбора
 * пропускала, а программа гейта ошибок отказывала: на один файл было два ответа.
 */
export function parseTsconfig(config: ArchConfig, tsconfig: string): ParsedTsconfig {
  const parsed = ts.getParsedCommandLineOfConfigFile(
    join(config.root, tsconfig),
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
        throw new Error(
          `${tsconfig} не читается: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')}`,
        );
      },
    },
  );
  if (parsed === undefined || parsed.errors.length > 0) {
    throw new Error(
      `${tsconfig} разобран с ошибками: ${(parsed?.errors ?? [])
        .map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'))
        .join('; ')}`,
    );
  }
  return parsed;
}
