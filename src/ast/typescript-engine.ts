import type { TypescriptEngine } from '../types/typescript-engine.type';
import { loadedTypescript } from './loaded-typescript';

/**
 * Каким компилятором пакет разбирает исходники: `typescript` проекта (5.9,
 * 6.x) или `@typescript/typescript6` (проект на TypeScript 7+). Нет ни того,
 * ни другого — отказ с тем, что поставить.
 */
export function typescriptEngine(): TypescriptEngine {
  const { module, version } = loadedTypescript();
  return Object.freeze({ module, version });
}
