/**
 * An SQL statement after parsing the migration text.
 *
 * `text` is the statement without comments, with spaces collapsed: the gate
 * message shows it. `masked` is the same, but the content of string literals and
 * dollar-quoted bodies is taken out: classification uses it, and the word DROP in the text of
 * RAISE or in a DO body does not look like a statement.
 */
export interface SqlStatement {
  readonly text: string;
  readonly masked: string;
  /**
   * The content of the strings taken out of `masked` (each one is `''` there), in order:
   * quotes removed, a doubled quote (and `\…` in `E'…'`) expanded.
   */
  readonly literals: readonly string[];
  /** Dollar-quoted bodies (each one is `$body$` in `masked`), in order, without tags. */
  readonly bodies: readonly string[];
  /** Position of the first character of the statement in the parsed text (comments before it do not count). */
  readonly offset: number;
}
