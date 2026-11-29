import { failureText } from '../errors/failure-text';
import type { Document } from './types/document.type';
import type { Stage } from './types/stage.type';

/** Common helpers for parsing Node pins. Part of `nodeFloorReaders`. */
export function commonReaders() {
  const stageLabel = (stage: Stage): string => stage.name ?? `#${stage.line}`;

  /** A parse error is a violation line, not a crash of the whole suite (otherwise "0 total"). */
  const describeError = failureText;

  const isDocument = (value: unknown): value is Document =>
    value !== null && typeof value === 'object' && !Array.isArray(value);

  return { stageLabel, describeError, isDocument };
}
