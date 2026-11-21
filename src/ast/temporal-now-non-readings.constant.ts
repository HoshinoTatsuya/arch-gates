import { deepFreeze } from '../deep-freeze';

/**
 * Члены `Temporal.Now`, которые не читают часы: `timeZoneId()` — имя пояса
 * системы, а не момент. Прочие (`instant`, `zonedDateTimeISO`,
 * `plainDateTimeISO`, `plainDateISO`, `plainTimeISO`) — показания: разность
 * двух `plainTimeISO()` — тот же замер стенными часами, только по времени суток.
 */
export const TEMPORAL_NOW_NON_READINGS = ['timeZoneId'] as const;

deepFreeze(TEMPORAL_NOW_NON_READINGS);
