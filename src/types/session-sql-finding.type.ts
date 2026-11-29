/**
 * Session state in SQL text: `form` is which form of the class (or
 * "not parsed: …" if the text could not be parsed), `text` is the statement,
 * `offset` is the position of the start of the statement in the input text.
 */
export interface SessionSqlFinding {
  readonly form: string;
  readonly text: string;
  readonly offset: number;
}
