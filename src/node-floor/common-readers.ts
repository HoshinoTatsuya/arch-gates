import { failureText } from '../errors/failure-text';
import type { Document } from './types/document.type';
import type { Stage } from './types/stage.type';

/** Общие помощники разбора закреплений Node. Часть `nodeFloorReaders`. */
export function commonReaders() {
  const stageLabel = (stage: Stage): string => stage.name ?? `#${stage.line}`;

  /** Ошибка разбора — строка нарушения, а не падение всего набора (иначе «0 total»). */
  const describeError = failureText;

  const isDocument = (value: unknown): value is Document =>
    value !== null && typeof value === 'object' && !Array.isArray(value);

  return { stageLabel, describeError, isDocument };
}
