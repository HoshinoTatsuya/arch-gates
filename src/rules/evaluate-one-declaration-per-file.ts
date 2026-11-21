import { listTopLevelDeclarations } from '../ast/list-top-level-declarations';
import { parseSourceFile } from '../ast/parse-source-file';
import { listSourceFiles } from '../files/list-source-files';
import { compareAllowlist } from '../ratchet/compare-allowlist';
import type { ArchConfig } from '../types/arch-config.type';
import type { GateResult } from '../types/gate-result.type';
import type { ReasonedAllowlist } from '../types/reasoned-allowlist.type';
import { isProductionFile } from './is-production-file';

/**
 * «Один файл — одна сущность»: класс, интерфейс, тип, enum, функция,
 * пространство имён, каждая переменная и `export default <выражение>`.
 * Экспорт не учитывается: приватный помощник рядом с классом — вторая сущность.
 */
export function evaluateOneDeclarationPerFile(
  config: ArchConfig,
  allowlist: ReasonedAllowlist,
  include: (file: string) => boolean = isProductionFile,
  minReasonLength = 30,
): GateResult & { readonly actual: Readonly<Record<string, number>> } {
  const files = listSourceFiles(config).filter(include);
  const found = new Map<string, string[]>();
  for (const file of files) {
    const declarations = listTopLevelDeclarations(parseSourceFile(config, file));
    if (declarations.length > 1) {
      found.set(file, declarations);
    }
  }
  // Allowlist считает СУЩНОСТИ, а не находки: допущено 3 — значит три сущности.
  const asItems = new Map([...found].map(([file, names]) => [file, names] as const));
  const { violations, stale, unexplained } = compareAllowlist(
    asItems,
    allowlist,
    (file, names) => [`${file}: ${names.join(', ')}`],
    minReasonLength,
  );
  return {
    sampleSize: files.length,
    violations,
    stale,
    unexplained,
    actual: Object.fromEntries([...found].map(([file, names]) => [file, names.length])),
  };
}
