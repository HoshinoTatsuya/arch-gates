import { deepFreeze } from '../deep-freeze';

/**
 * Default values of the destructive DDL gate.
 *
 * `minReasonLength` is the reason threshold: "see the migration" and "it has to be so" are not a reason.
 * `excerptLength` is how many characters of the statement the message shows.
 * `doObjectPrefix`: a DO block has no object, the entry names it by its number in the
 * migration (`#1`).
 */
export const DESTRUCTIVE_MIGRATION_DEFAULTS = {
  minReasonLength: 60,
  excerptLength: 160,
  doObjectPrefix: '#',
} as const;

deepFreeze(DESTRUCTIVE_MIGRATION_DEFAULTS);
