import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { failureText } from '../errors/failure-text';
import type { ArchConfig } from '../types/arch-config.type';

/**
 * Самопроверка правила на контрольных проектах (`GATE_CONTROLS`): обе
 * фикстуры пишутся во временные каталоги и судятся ТОЙ ЖЕ функцией, что и
 * дерево проекта (`judge`). Ответ — нарушения на запрещённой (обязаны быть) и
 * на разрешённой (обязаны отсутствовать); `errors` — оценка упала. Упавшая
 * оценка — не «нашла нарушение»: иначе сломанное правило проходило бы
 * контроль на запрещённой фикстуре. Каталог фикстуры удаляется только
 * если создан здесь (mkdtemp с префиксом): путь удаления не приходит извне.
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
      errors.push(`${which}: оценка упала — ${failureText(error)}`);
      return [];
    } finally {
      if (root.includes('arch-gates-control-')) {
        rmSync(root, { recursive: true, force: true });
      }
    }
  };
  return { red: run('запрещённая', control.red), green: run('разрешённая', control.green), errors };
}
