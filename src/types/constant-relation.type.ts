/**
 * Соотношение двух констант из разных модулей: `greater` строго больше
 * `lesser`, и — если задан `maxRatio` — не больше `lesser × maxRatio`.
 * Константа — `{ file, name }`: путь от корня и имя (`LOCK_MS`,
 * `TIMEOUTS.lock`). Пример: окно блокировки задачи больше потолка её
 * выполнения, но не намного (иначе окно — это время возврата задачи после
 * смерти воркера).
 */
export interface ConstantRelation {
  readonly name: string;
  readonly greater: { readonly file: string; readonly name: string };
  readonly lesser: { readonly file: string; readonly name: string };
  readonly maxRatio?: number;
}
