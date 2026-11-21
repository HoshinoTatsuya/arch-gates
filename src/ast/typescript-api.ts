import type TS from 'typescript';

import { loadedTypescript } from './loaded-typescript';

/**
 * JS API компилятора для модулей пакета — вместо `import ts from 'typescript'`:
 * статический импорт брал бы главный вход `typescript` проекта, а у TypeScript
 * 7 в нём API нет (`ts.ScriptTarget` — undefined). Обращение к члену загружает
 * компилятор (`loadedTypescript`) при первом разборе, а не при импорте пакета.
 */
export const ts: typeof TS = new Proxy({} as typeof TS, {
  get: (_target, key) => Reflect.get(loadedTypescript().api, key),
});
