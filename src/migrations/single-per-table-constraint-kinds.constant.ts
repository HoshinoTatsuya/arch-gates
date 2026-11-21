import { deepFreeze } from '../deep-freeze';

/**
 * Виды ограничений, которых у таблицы не больше одного: ключ безымянного
 * ограничения такого вида — `таблица.вид` без списка колонок (`t.primary_key`).
 * Два таких ограничения на одной таблице Postgres не примет, поэтому ключи не
 * сталкиваются, а прежние записи allowlist остаются верными. Прочие виды
 * (UNIQUE, FOREIGN KEY, CHECK, EXCLUDE) называются со списком колонок или
 * выражением: иначе одна запись покрывала бы два разных ограничения.
 */
export const SINGLE_PER_TABLE_CONSTRAINT_KINDS = ['PRIMARY KEY'] as const;

deepFreeze(SINGLE_PER_TABLE_CONSTRAINT_KINDS);
