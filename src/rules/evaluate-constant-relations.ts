import { parseSourceFile } from '../ast/parse-source-file';
import { evaluateConstant } from '../constants/evaluate-constant';
import type { ArchConfig } from '../types/arch-config.type';
import type { ConstantRelation } from '../types/constant-relation.type';

/**
 * Relations of constants from different modules (`ConstantRelation`) — the values
 * are read from the sources (`evaluateConstant`), not repeated as numbers in the
 * gate: a duplicate would drift from the code the same way the constants
 * themselves drifted. Two assertions per relation: strictly greater AND (with `maxRatio`)
 * not much greater — the second catches exactly the case where the first is green.
 * A constant that cannot be evaluated is a violation.
 */
export function evaluateConstantRelations(
  config: ArchConfig,
  relations: readonly ConstantRelation[],
): {
  readonly checked: number;
  readonly values: Readonly<Record<string, number>>;
  readonly violations: readonly string[];
} {
  const violations: string[] = [];
  const values: Record<string, number> = {};
  let checked = 0;
  const constantValue = (constant: { file: string; name: string }): number | null => {
    const key = `${constant.file}#${constant.name}`;
    try {
      const result = evaluateConstant(parseSourceFile(config, constant.file), constant.file, constant.name);
      if (result.value === null) {
        violations.push(`${key}: not evaluated — ${result.reason}`);
        return null;
      }
      values[key] = result.value;
      return result.value;
    } catch (error) {
      violations.push(`${key}: file not read — ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  };
  for (const relation of relations) {
    const greater = constantValue(relation.greater);
    const lesser = constantValue(relation.lesser);
    if (greater === null || lesser === null) {
      continue;
    }
    checked += 1;
    if (!(greater > lesser)) {
      violations.push(
        `${relation.name}: ${relation.greater.name} (${greater}) is not greater than ${relation.lesser.name} (${lesser})`,
      );
    }
    if (relation.maxRatio !== undefined && greater > lesser * relation.maxRatio) {
      violations.push(
        `${relation.name}: ${relation.greater.name} (${greater}) is greater than ${relation.lesser.name} × ${relation.maxRatio} (${lesser * relation.maxRatio})`,
      );
    }
  }
  return { checked, values, violations };
}
