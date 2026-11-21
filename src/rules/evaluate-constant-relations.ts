import { parseSourceFile } from '../ast/parse-source-file';
import { evaluateConstant } from '../constants/evaluate-constant';
import type { ArchConfig } from '../types/arch-config.type';
import type { ConstantRelation } from '../types/constant-relation.type';

/**
 * Соотношения констант из разных модулей (`ConstantRelation`) — значения
 * читаются из исходников (`evaluateConstant`), а не повторяются числами в
 * гейте: дубль разошёлся бы с кодом тем же способом, каким разошлись сами
 * константы. Два утверждения на соотношение: строго больше И (с `maxRatio`)
 * не намного больше — второе ловит ровно тот случай, где первое зелено.
 * Константа, которую не вычислить, — нарушение.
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
        violations.push(`${key}: не вычислено — ${result.reason}`);
        return null;
      }
      values[key] = result.value;
      return result.value;
    } catch (error) {
      violations.push(`${key}: файл не прочитан — ${error instanceof Error ? error.message : String(error)}`);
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
        `${relation.name}: ${relation.greater.name} (${greater}) не больше ${relation.lesser.name} (${lesser})`,
      );
    }
    if (relation.maxRatio !== undefined && greater > lesser * relation.maxRatio) {
      violations.push(
        `${relation.name}: ${relation.greater.name} (${greater}) больше ${relation.lesser.name} × ${relation.maxRatio} (${lesser * relation.maxRatio})`,
      );
    }
  }
  return { checked, values, violations };
}
