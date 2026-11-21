/**
 * Компилятор, которым пакет разбирает исходники (`typescriptEngine()`):
 * `typescript` — компилятор проекта, если у него есть JS API (5.9, 6.x);
 * `@typescript/typescript6` — API 6.x для проекта на TypeScript 7+, где
 * главный вход `typescript` JS API компилятора не содержит.
 */
export interface TypescriptEngine {
  readonly module: 'typescript' | '@typescript/typescript6';
  readonly version: string;
}
