import { deepFreeze } from '../deep-freeze';

/**
 * Значения гейта разрушающего DDL по умолчанию.
 *
 * `minReasonLength` — порог причины: «см. миграцию» и «так надо» — не причина.
 * `excerptLength` — сколько знаков оператора показывает сообщение.
 * `doObjectPrefix` — у DO-блока объекта нет, запись называет его номером в
 * миграции (`#1`).
 */
export const DESTRUCTIVE_MIGRATION_DEFAULTS = {
  minReasonLength: 60,
  excerptLength: 160,
  doObjectPrefix: '#',
} as const;

deepFreeze(DESTRUCTIVE_MIGRATION_DEFAULTS);
