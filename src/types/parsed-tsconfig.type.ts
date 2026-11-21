/**
 * Разобранный tsconfig (`parseTsconfig`): файлы выборки и опции компилятора —
 * свой тип вместо `ts.ParsedCommandLine` (в TypeScript 7 его в главном входе
 * `typescript` нет).
 */
export interface ParsedTsconfig {
  readonly fileNames: readonly string[];
  readonly options: Readonly<Record<string, unknown>>;
}
