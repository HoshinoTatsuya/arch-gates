import type { Pin } from './pin.type';

/** The pins of an artifact and what in it was not parsed or is forbidden. */
export type Reading = { pins: Pin[]; problems: string[] };
