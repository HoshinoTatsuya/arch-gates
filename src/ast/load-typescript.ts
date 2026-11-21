import type TS from 'typescript';

import { failureText } from '../errors/failure-text';
import type { TypescriptEngine } from '../types/typescript-engine.type';

/**
 * JS API компилятора TypeScript для разбора исходников, по порядку:
 *  1. `typescript` проекта (peer), если в нём есть `createSourceFile` и
 *     `createProgram` — TypeScript 5.9 и 6.x: разбор тем же компилятором, что
 *     собирает проект;
 *  2. `@typescript/typescript6` — API 6.x для проекта на TypeScript 7+: главный
 *     вход `typescript` 7 содержит только `{version, versionMajorMinor}`, JS API
 *     ушло в `typescript/unstable/*` (нестабильно, другое дерево разбора);
 *  3. иначе — отказ с тем, что поставить. Не «пропустить разбор»: гейт, который
 *     не смог разобрать, отвечал бы «нарушений нет» про то, чего не видел.
 *
 * `load` — загрузчик модуля по имени (require пакета: peer `typescript`
 * разрешается так же, как его разрешает пакет).
 */
export function loadTypescript(
  load: (id: string) => unknown,
): TypescriptEngine & { readonly api: typeof TS } {
  const tried: string[] = [];
  for (const id of ['typescript', '@typescript/typescript6'] as const) {
    let candidate: unknown;
    try {
      candidate = load(id);
    } catch (error) {
      tried.push(`${id} не загружается (${failureText(error).split('\n')[0]})`);
      continue;
    }
    const api = (typeof candidate === 'object' && candidate !== null ? candidate : {}) as Partial<typeof TS>;
    if (typeof api.createSourceFile === 'function' && typeof api.createProgram === 'function') {
      return { module: id, version: String(api.version), api: api as typeof TS };
    }
    tried.push(`${id}${typeof api.version === 'string' ? ` ${api.version}` : ''} — без JS API компилятора`);
  }
  throw new Error(
    `@hoshinotatsuya/arch-gates: нет компилятора TypeScript с JS API (createSourceFile, createProgram) для разбора исходников: ${tried.join('; ')}. ` +
      'С TypeScript 7+ API даёт пакет @typescript/typescript6 — зависимость arch-gates: переустановите зависимости проекта.',
  );
}
