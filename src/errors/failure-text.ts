/**
 * Текст брошенного значения для отчёта гейта, который сам не бросает. Ошибка —
 * её `message` (как прежде: форма строк отчёта не меняется), иное значение —
 * `String(value)`. Но `String()` на значении без прототипа
 * (`Object.create(null)`) или с бросающим `toString` / `Symbol.toPrimitive`
 * бросает TypeError, а геттер `message` может бросить сам — и ветка, которая
 * разбирает отказ загрузчика или правила пользователя, роняла бы гейт стеком
 * вместо строки нарушения. Тогда — `message`, если это строка, иначе тег
 * объекта (`[object Object]`).
 */
export function failureText(value: unknown): string {
  try {
    if (value instanceof Error && typeof value.message === 'string') {
      return value.message;
    }
  } catch {
    // геттер message бросил — текст ищется дальше
  }
  try {
    return String(value);
  } catch {
    // String() бросил — текст ищется дальше
  }
  try {
    const message = (value as { message?: unknown } | null)?.message;
    if (typeof message === 'string') {
      return message;
    }
  } catch {
    // геттер message бросил — остаётся тег объекта
  }
  try {
    return Object.prototype.toString.call(value);
  } catch {
    return '[значение без текста]';
  }
}
