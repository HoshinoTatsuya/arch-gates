/**
 * A relation of two constants from different modules: `greater` is strictly greater than
 * `lesser`, and — if `maxRatio` is set — not greater than `lesser × maxRatio`.
 * A constant is `{ file, name }`: a path from the root and a name (`LOCK_MS`,
 * `TIMEOUTS.lock`). Example: the lock window of a task is greater than its execution
 * ceiling, but not by much (otherwise the window is the time it takes for the task to come back after
 * a worker dies).
 */
export interface ConstantRelation {
  readonly name: string;
  readonly greater: { readonly file: string; readonly name: string };
  readonly lesser: { readonly file: string; readonly name: string };
  readonly maxRatio?: number;
}
