import { join } from 'node:path';

import { ts } from '../ast/typescript-api';

import type { ArchConfig } from '../types/arch-config.type';
import type { ParsedTsconfig } from '../types/parsed-tsconfig.type';

/**
 * Parsing of tsconfig by the compiler — one for all gates: a configuration with errors
 * (a typo in an option, an empty sample `No inputs were found`, a broken `extends`) is a
 * refusal with the error text. Previously the type-check sample skipped parse errors,
 * while the gate program refused on errors: there were two answers for one file.
 */
export function parseTsconfig(config: ArchConfig, tsconfig: string): ParsedTsconfig {
  const parsed = ts.getParsedCommandLineOfConfigFile(
    join(config.root, tsconfig),
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
        throw new Error(
          `${tsconfig} is not readable: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')}`,
        );
      },
    },
  );
  if (parsed === undefined || parsed.errors.length > 0) {
    throw new Error(
      `${tsconfig} parsed with errors: ${(parsed?.errors ?? [])
        .map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'))
        .join('; ')}`,
    );
  }
  return parsed;
}
