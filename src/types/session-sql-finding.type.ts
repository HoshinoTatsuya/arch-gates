/**
 * Сессионное состояние в тексте SQL: `form` — какая форма класса (или
 * «не разобрано: …», если текст не дал себя разобрать), `text` — оператор,
 * `offset` — позиция начала оператора во входном тексте.
 */
export interface SessionSqlFinding {
  readonly form: string;
  readonly text: string;
  readonly offset: number;
}
