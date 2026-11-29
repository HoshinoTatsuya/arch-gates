import { deepFreeze } from '../deep-freeze';

/**
 * Members of `Temporal.Now` that do not read the clock: `timeZoneId()` is the name of the system
 * time zone, not a moment. The others (`instant`, `zonedDateTimeISO`,
 * `plainDateTimeISO`, `plainDateISO`, `plainTimeISO`) are readings: the difference
 * of two `plainTimeISO()` is the same wall-clock measurement, only by time of day.
 */
export const TEMPORAL_NOW_NON_READINGS = ['timeZoneId'] as const;

deepFreeze(TEMPORAL_NOW_NON_READINGS);
