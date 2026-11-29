import { SESSION_SQL_FORMS } from './session-sql-forms.constant';
import { sessionStatementForms } from './session-statement-forms';

/**
 * For text that did not parse (an unclosed string, comment,
 * `$` quote): whether in ANY reading it can carry session
 * state. Text from a source can be a fragment that gets completed at
 * run time, so the boundary of a string or a comment is unknown: a statement
 * can start after any `;`, line end, `*\/` or `$` quote, and
 * the content after `'`, `--`, `/*` can turn out to be both code and data: each
 * piece is judged as a whole and cut at the first such mark (a legitimate twin
 * like `ON COMMIT DROP` behind a quote does not save the cut reading). Calls
 * are looked for in the whole text. `undefined` means no reading gives a form of the
 * class ("Don't forget" is just prose with an apostrophe).
 */
export function permissiveSessionForm(text: string): { form: string; text: string } | undefined {
  const raw = text.replace(/"/g, '');
  for (const { form, pattern } of SESSION_SQL_FORMS.functions) {
    if (pattern.test(raw)) {
      return { form, text: raw };
    }
  }
  if (SESSION_SQL_FORMS.setConfig.call.test(raw)) {
    return { form: SESSION_SQL_FORMS.setConfig.form, text: raw };
  }
  for (const piece of raw.split(/;|\n|\*\/|\$[\p{L}_]*\$/u)) {
    for (const variant of [piece, piece.split(/'|--|\/\*/)[0] ?? '']) {
      const start = variant.replace(/^(?:\s|--|\/\*)+/, '');
      const [form] = sessionStatementForms(start);
      if (form !== undefined) {
        return { form, text: start.trim() };
      }
    }
  }
  return undefined;
}
