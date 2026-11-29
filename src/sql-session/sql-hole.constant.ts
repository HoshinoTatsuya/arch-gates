/**
 * What the gate replaces in SQL text with what is not visible in the source: a template
 * substitution (`${…}`), a concatenation operand that is not a string, `%I`/`%L`
 * in `format`. A character from the Unicode private use area — it never occurs in SQL,
 * and in messages it is shown as `?`.
 */
export const SQL_HOLE = '\uE000';
