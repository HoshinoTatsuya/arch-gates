import { deepFreeze } from '../deep-freeze';

/**
 * Words after which a query executed on object creation (`CREATE TABLE
 * … AS`, `CREATE MATERIALIZED VIEW … AS`) stops being only a read.
 * A statement with any of them is an unknown form, not "additive": creating a
 * table must not smuggle a write to live rows (a CTE with UPDATE, DELETE).
 * A match in a quoted name (`"update"`) too is an error on the side of refusal.
 */
export const DATA_MODIFYING_KEYWORDS = ['INSERT', 'UPDATE', 'DELETE', 'MERGE', 'TRUNCATE'] as const;

deepFreeze(DATA_MODIFYING_KEYWORDS);
