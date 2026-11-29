import type { TypescriptEngine } from '../types/typescript-engine.type';
import { loadedTypescript } from './loaded-typescript';

/**
 * Which compiler the package parses sources with: the project's `typescript` (5.9,
 * 6.x) or `@typescript/typescript6` (a project on TypeScript 7+). If there is neither
 * one nor the other, a refusal saying what to install.
 */
export function typescriptEngine(): TypescriptEngine {
  const { module, version } = loadedTypescript();
  return Object.freeze({ module, version });
}
