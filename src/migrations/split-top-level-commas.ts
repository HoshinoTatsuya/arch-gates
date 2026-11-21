/**
 * Деление текста SQL по запятым верхнего уровня: вне скобок и вне
 * идентификаторов в двойных кавычках. Литералы к этому моменту уже вынуты
 * (splitSqlStatements), поэтому запятая в строке сюда не доходит.
 */
export function splitTopLevelCommas(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quoted = false;
  let current = '';
  for (const char of text) {
    if (char === '"') {
      quoted = !quoted;
    } else if (!quoted && char === '(') {
      depth += 1;
    } else if (!quoted && char === ')') {
      depth -= 1;
    }
    if (char === ',' && depth === 0 && !quoted) {
      parts.push(current.trim());
      current = '';
    } else {
      current += char;
    }
  }
  parts.push(current.trim());
  return parts;
}
