import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { failureText } from '../errors/failure-text';
import type { ArchConfig } from '../types/arch-config.type';

/**
 * Self-check of a rule on control projects (`GATE_CONTROLS`): both
 * fixtures are written into temporary directories and judged by THE SAME function as
 * the project tree (`judge`). The answer is the violations on the forbidden one (they must exist) and
 * on the allowed one (they must be absent); `errors` means the evaluation crashed. A crashed
 * evaluation is not "found a violation": otherwise a broken rule would pass the
 * control on the forbidden fixture. A fixture directory is removed only
 * if it was created here (mkdtemp with a prefix): the removal path does not come from outside.
 */
export function checkGateControl(
  control: {
    readonly red: Readonly<Record<string, string | null>>;
    readonly green: Readonly<Record<string, string | null>>;
  },
  judge: (config: ArchConfig) => readonly string[],
): {
  readonly red: readonly string[];
  readonly green: readonly string[];
  readonly errors: readonly string[];
} {
  const errors: string[] = [];
  const run = (which: string, files: Readonly<Record<string, string | null>>): readonly string[] => {
    const root = mkdtempSync(join(tmpdir(), 'arch-gates-control-'));
    try {
      for (const [path, text] of Object.entries(files)) {
        const full = join(root, path);
        if (text === null) {
          mkdirSync(full, { recursive: true });
        } else {
          mkdirSync(dirname(full), { recursive: true });
          writeFileSync(full, text);
        }
      }
      return judge({ root, ratchetFormatter: 'none' });
    } catch (error) {
      errors.push(`${which}: evaluation failed — ${failureText(error)}`);
      return [];
    } finally {
      if (root.includes('arch-gates-control-')) {
        rmSync(root, { recursive: true, force: true });
      }
    }
  };
  return { red: run('forbidden', control.red), green: run('allowed', control.green), errors };
}
