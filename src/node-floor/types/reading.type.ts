import type { Pin } from './pin.type';

/** Закрепления артефакта и то, что в нём не разобралось или запрещено. */
export type Reading = { pins: Pin[]; problems: string[] };
