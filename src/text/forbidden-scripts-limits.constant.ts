import { deepFreeze } from '../deep-freeze';

/**
 * Limits of the "no forbidden scripts" rule.
 *  - `binaryProbeBytes`: how many bytes from the start of a file are looked at for a NUL byte
 *    (the way git tells a binary file);
 *  - `excerptLength`: how many characters of a line, from the first forbidden one, a
 *    violation shows.
 */
export const FORBIDDEN_SCRIPTS_LIMITS = { binaryProbeBytes: 8 * 1024, excerptLength: 40 } as const;
deepFreeze(FORBIDDEN_SCRIPTS_LIMITS);
