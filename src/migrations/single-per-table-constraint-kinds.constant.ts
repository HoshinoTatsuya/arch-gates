import { deepFreeze } from '../deep-freeze';

/**
 * Constraint kinds of which a table has at most one: the key of an unnamed
 * constraint of such a kind is `table.kind` without a column list (`t.primary_key`).
 * Postgres will not accept two such constraints on one table, so the keys do not
 * collide, and earlier allowlist entries stay correct. Other kinds
 * (UNIQUE, FOREIGN KEY, CHECK, EXCLUDE) are named with a column list or an
 * expression: otherwise one entry would cover two different constraints.
 */
export const SINGLE_PER_TABLE_CONSTRAINT_KINDS = ['PRIMARY KEY'] as const;

deepFreeze(SINGLE_PER_TABLE_CONSTRAINT_KINDS);
