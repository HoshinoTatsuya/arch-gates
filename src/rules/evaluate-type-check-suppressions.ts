import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { listSourceFiles } from '../files/list-source-files';
import { orderedVerdicts } from '../ratchet/ordered-verdicts';
import { filesOfTsconfig } from '../typecheck/files-of-tsconfig';
import { findSuppressionLines } from '../typecheck/find-suppression-lines';
import type { ArchConfig } from '../types/arch-config.type';

/**
 * Директивы ts-nocheck / ts-ignore (с префиксом @) в файлах, которые компилятор берёт в проверку по
 * каждой из конфигураций. Одна директива обнуляла strict-храповик и зону
 * (найдено ревью): typecheck, lint и гейты оставались зелёными.
 *
 * Выборка — корневые файлы конфигурации (`fileNames` разбора tsconfig), а не
 * все файлы программы: `.d.ts` зависимостей сюда не попадают (шаблоны
 * include компилятор не пускает в node_modules).
 *
 * Покрытие (`uncovered`): исходник под каталогами исходников
 * (`listSourceFiles`), которого не берёт НИ ОДНА конфигурация, — то же
 * подавление, только на каталог: `exclude: ["src/legacy"]` в tsconfig
 * выключает проверку типов надёжнее директивы и мимо неё. Допущение —
 * `allowUnchecked: {путь или каталог: причина}` (причина не короче
 * `minReasonLength`, по умолчанию 30); запись, которой нечего прятать, —
 * устаревшая.
 */
export function evaluateTypeCheckSuppressions(
  config: ArchConfig,
  tsconfigs: readonly string[],
  exclude: (file: string) => boolean = () => false,
  options: {
    readonly allowUnchecked?: Readonly<Record<string, string>>;
    readonly minReasonLength?: number;
  } = {},
): {
  readonly filesByConfig: Readonly<Record<string, readonly string[]>>;
  readonly violations: readonly string[];
  readonly uncovered: readonly string[];
  readonly stale: readonly string[];
  readonly unexplained: readonly string[];
} {
  const filesByConfig = Object.fromEntries(
    tsconfigs.map((tsconfig) => [tsconfig, filesOfTsconfig(config, tsconfig)]),
  );
  const files = [...new Set(Object.values(filesByConfig).flat())].filter((file) => !exclude(file)).sort();
  // Файл, который конфигурация называет, а прочитать нельзя (`files` с
  // отсутствующим путём, удалён между разбором конфигурации и чтением), —
  // нарушение «не прочитан», а не исключение, роняющее гейт стеком, и не
  // пропуск: «не смотрели» не равно «директив нет».
  const violations = files.flatMap((file) => {
    let text: string;
    try {
      text = readFileSync(join(config.root, file), 'utf8');
    } catch (error) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'ошибка';
      return [`${file}: файл проверки типов не прочитан (${code})`];
    }
    return findSuppressionLines(text).map((line) => `${file}:${line}`);
  });

  const allowUnchecked = options.allowUnchecked ?? {};
  const covers = (key: string, file: string): boolean =>
    file === key || file.startsWith(`${key.replace(/\/$/, '')}/`);
  const checked = new Set(Object.values(filesByConfig).flat());
  const used = new Set<string>();
  const uncovered = listSourceFiles(config)
    .filter((file) => !checked.has(file))
    .filter((file) => {
      const key = Object.keys(allowUnchecked).find((candidate) => covers(candidate, file));
      if (key !== undefined) {
        used.add(key);
      }
      return key === undefined;
    });
  const minReasonLength = options.minReasonLength ?? 30;
  return {
    filesByConfig,
    violations,
    uncovered,
    stale: Object.keys(allowUnchecked).filter((key) => !used.has(key)),
    unexplained: orderedVerdicts(allowUnchecked, minReasonLength),
  };
}
