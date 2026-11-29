import { listTopLevelDeclarations } from '../ast/list-top-level-declarations';
import { parseSourceFile } from '../ast/parse-source-file';
import { listSourceFiles } from '../files/list-source-files';
import { compareAllowlist } from '../ratchet/compare-allowlist';
import type { ArchConfig } from '../types/arch-config.type';
import type { GateResult } from '../types/gate-result.type';
import type { ReasonedAllowlist } from '../types/reasoned-allowlist.type';
import { isProductionFile } from './is-production-file';

/**
 * "One file — one entity": a class, an interface, a type, an enum, a function,
 * a namespace, each variable and `export default <expression>`.
 * Export does not matter: a private helper next to a class is a second entity.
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
  // The allowlist counts ENTITIES, not findings: 3 allowed means three entities.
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
