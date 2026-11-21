import { SESSION_SQL_FORMS } from './session-sql-forms.constant';
import { sessionStatementForms } from './session-statement-forms';

/**
 * Для текста, который не разобрался (незакрытая строка, комментарий,
 * `$`-кавычка): может ли он при КАКОМ-НИБУДЬ прочтении нести сессионное
 * состояние. Текст из исходника бывает фрагментом, который допишут во время
 * выполнения, поэтому граница строки или комментария неизвестна: оператор
 * может начаться после любой `;`, конца строки, `*\/` или `$`-кавычки, а
 * содержимое после `'`, `--`, `/*` — оказаться и кодом, и данными: каждый
 * кусок судится целиком и обрезанным до первой такой метки (законный двойник
 * вроде `ON COMMIT DROP` за кавычкой обрезанное прочтение не спасает). Вызовы
 * ищутся во всём тексте. `undefined` — ни одно прочтение не даёт формы
 * класса («Don't forget» — просто проза с апострофом).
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
