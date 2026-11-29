import { SESSION_SQL_FORMS } from './session-sql-forms.constant';

/**
 * The `SESSION_SQL_FORMS.statements` forms of the statement `code` (code without strings and
 * comments): the start of the statement is judged and, in the body of a DO/function, each place
 * after `BEGIN`/`THEN`/`ELSE`/`LOOP`. A prose start (`Reset password`) is not a command.
 */
export function sessionStatementForms(code: string): string[] {
  const starts = [code.trim()];
  const blockStart = new RegExp(
    SESSION_SQL_FORMS.blockStart.source,
    `${SESSION_SQL_FORMS.blockStart.flags}g`,
  );
  for (const match of code.matchAll(blockStart)) {
    starts.push(code.slice(match.index + match[0].length).trim());
  }
  const forms = new Set<string>();
  for (const start of starts) {
    const word = /^[\p{L}]+/u.exec(start)?.[0] ?? '';
    if (SESSION_SQL_FORMS.proseWord.test(word)) {
      continue;
    }
    for (const statement of SESSION_SQL_FORMS.statements) {
      if (statement.start.test(start) && statement.unless?.test(start) !== true) {
        forms.add(statement.form);
      }
    }
  }
  return [...forms];
}
