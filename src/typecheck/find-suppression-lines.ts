/**
 * Директивы ts-nocheck и ts-ignore (с префиксом @) в любом регистре и в любой
 * форме комментария (компилятор узнаёт их так же). ts-expect-error разрешён: он
 * краснеет сам,
 * если ошибки на строке нет. Упоминание в строке или прозе — тоже находка:
 * лишний отказ дешевле пропущенной директивы.
 */
const SUPPRESSION = /@ts-(?:nocheck|ignore)/i;

/** Номера строк (с 1), где стоит директива подавления проверки типов. */
export const findSuppressionLines = (text: string): number[] =>
  text.split('\n').flatMap((line, index) => (SUPPRESSION.test(line) ? [index + 1] : []));
