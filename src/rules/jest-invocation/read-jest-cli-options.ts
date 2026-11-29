import { realpathSync } from 'node:fs';
import { join, sep } from 'node:path';

import type { JestCliOption } from '../../types/jest-cli-option.type';
import { JEST_CLI_OPTIONS } from './jest-cli-options.constant';

/**
 * The flag table of the PROJECT's jest: the `jest-cli` from which the project's `jest`
 * runs (`yargsOptions`). Flags change between jest majors
 * (`--testPathPattern` → `--testPathPatterns`), and a table from the rule's head
 * would drift from what jest accepts. Jest not found or a table of the wrong
 * shape — the JEST_CLI_OPTIONS snapshot (`source: 'snapshot'`).
 */
export function readJestCliOptions(root: string): {
  readonly options: Readonly<Record<string, JestCliOption>>;
  readonly source: 'project' | 'snapshot';
} {
  try {
    const { createRequire } = process.getBuiltinModule('node:module');
    const fromRoot = createRequire(join(root, 'package.json'));
    const jestManifest = realpathSync(fromRoot.resolve('jest/package.json'));
    // The project's jest lies in node_modules of the root or of its ancestor; one found through
    // NODE_PATH elsewhere is not the project's jest.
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
