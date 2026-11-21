import { realpathSync } from 'node:fs';
import { join, sep } from 'node:path';

import type { JestCliOption } from '../../types/jest-cli-option.type';
import { JEST_CLI_OPTIONS } from './jest-cli-options.constant';

/**
 * Таблица ключей jest ПРОЕКТА: `jest-cli`, от которого запускается `jest`
 * проекта (`yargsOptions`). Ключи между мажорами jest меняются
 * (`--testPathPattern` → `--testPathPatterns`), и таблица из головы правила
 * разошлась бы с тем, что примет jest. Jest не найден или таблица не той
 * формы — снимок JEST_CLI_OPTIONS (`source: 'snapshot'`).
 */
export function readJestCliOptions(root: string): {
  readonly options: Readonly<Record<string, JestCliOption>>;
  readonly source: 'project' | 'snapshot';
} {
  try {
    const { createRequire } = process.getBuiltinModule('node:module');
    const fromRoot = createRequire(join(root, 'package.json'));
    const jestManifest = realpathSync(fromRoot.resolve('jest/package.json'));
    // Jest проекта лежит в node_modules корня или его предка; найденный по
    // NODE_PATH в другом месте — не jest проекта.
    const base = jestManifest.slice(0, jestManifest.indexOf(`${sep}node_modules${sep}`));
    const realRoot = realpathSync(root);
    if (base === '' || !(realRoot === base || realRoot.startsWith(`${base}${sep}`))) {
      return { options: JEST_CLI_OPTIONS, source: 'snapshot' };
    }
    const fromJest = createRequire(jestManifest);
    const loaded: unknown = (fromJest('jest-cli') as { yargsOptions?: unknown }).yargsOptions;
    if (typeof loaded !== 'object' || loaded === null || Object.keys(loaded).length < 20) {
      return { options: JEST_CLI_OPTIONS, source: 'snapshot' };
    }
    const options: Record<string, JestCliOption> = {};
    for (const [name, raw] of Object.entries(loaded)) {
      const type = (raw as { type?: unknown }).type;
      const alias = (raw as { alias?: unknown }).alias;
      options[name] = {
        type: type === 'boolean' || type === 'number' || type === 'array' ? type : 'string',
        ...(typeof alias === 'string' ? { alias } : {}),
      };
    }
    return { options, source: 'project' };
  } catch {
    return { options: JEST_CLI_OPTIONS, source: 'snapshot' };
  }
}
