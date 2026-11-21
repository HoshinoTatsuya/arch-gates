import { SINGLE_PER_TABLE_CONSTRAINT_KINDS } from './single-per-table-constraint-kinds.constant';
import { splitTopLevelCommas } from './split-top-level-commas';
import { SQL_IDENTIFIER_PATTERN } from './sql-identifier-pattern.constant';
import { sqlObjectName } from './sql-object-name';

/**
 * Содержимое скобок, открытых в `text[open]`, с учётом вложенных скобок и
 * идентификаторов в двойных кавычках; не закрыты — null.
 */
const parenthesizedAt = (text: string, open: number): string | null => {
  let depth = 0;
  let quoted = false;
  for (let index = open; index < text.length; index += 1) {
    const char = text[index];
    if (char === '"') {
      quoted = !quoted;
    } else if (!quoted && char === '(') {
      depth += 1;
    } else if (!quoted && char === ')') {
      depth -= 1;
      if (depth === 0) {
        return text.slice(open + 1, index);
      }
    }
  }
  return null;
};

/** Что стоит между видом ограничения и скобкой его колонок или выражения. */
const LEAD_BEFORE_PARENTHESIS: Readonly<Record<string, RegExp>> = {
  unique: /^ ?(?:NULLS (?:NOT )?DISTINCT ?)?\(/i,
  foreign_key: /^ ?\(/,
  check: /^ ?\(/,
  exclude: /^(?: USING [A-Za-z_][A-Za-z0-9_]*)? ?\(/i,
};

/**
 * Объект безымянного ограничения для ключа allowlist: имя ему даст Postgres, и
 * гейт называет его видом и тем, на что оно наложено.
 *
 *  - PRIMARY KEY — `таблица.primary_key`: он у таблицы один
 *    (SINGLE_PER_TABLE_CONSTRAINT_KINDS);
 *  - UNIQUE, FOREIGN KEY — `таблица.unique(a,b)`, `таблица.foreign_key(a)`:
 *    колонки в форме sqlObjectName через запятую без пробелов;
 *  - CHECK, EXCLUDE — `таблица.check(<выражение>)`: текст в скобках без
 *    литералов (они вынуты splitSqlStatements, `'x'` → `''`) с пробелами,
 *    сжатыми до одного;
 *  - `UNIQUE USING INDEX i` — `таблица.unique(using index i)`.
 *
 * До этой формы ключом был вид (`t.unique`): два `ADD UNIQUE` на одной таблице
 * в одной миграции давали один ключ, и одна запись allowlist покрывала оба.
 *
 * `rest` — текст действия сразу после вида. `column` — колонка, к которой
 * ограничение приписано в `ADD COLUMN` (там списка колонок нет). Список или
 * выражение не разобраны — null: «не смог назвать» не становится похожим
 * именем.
 */
export function unnamedConstraintObject(
  table: string,
  kind: string,
  rest: string,
  column?: string,
): string | null {
  const upperKind = kind.toUpperCase();
  const name = upperKind.toLowerCase().replace(' ', '_');
  const singles: readonly string[] = SINGLE_PER_TABLE_CONSTRAINT_KINDS;
  if (singles.includes(upperKind)) {
    return `${table}.${name}`;
  }

  const usingIndex = new RegExp(String.raw`^ USING INDEX (${SQL_IDENTIFIER_PATTERN})`, 'i').exec(rest);
  if (usingIndex !== null) {
    const index = sqlObjectName(usingIndex[1] ?? '');
    return index === null ? null : `${table}.${name}(using index ${index})`;
  }

  if (column !== undefined && name !== 'check') {
    return `${table}.${name}(${column})`;
  }

  const lead = LEAD_BEFORE_PARENTHESIS[name]?.exec(rest);
  if (lead === undefined || lead === null) {
    return null;
  }
  const inner = parenthesizedAt(rest, lead[0].length - 1);
  if (inner === null) {
    return null;
  }
  if (name === 'check' || name === 'exclude') {
    const expression = inner.replace(/\s+/g, ' ').trim();
    return expression === '' ? null : `${table}.${name}(${expression})`;
  }
  const columns = splitTopLevelCommas(inner).map(sqlObjectName);
  return columns.length === 0 || columns.some((part) => part === null)
    ? null
    : `${table}.${name}(${columns.join(',')})`;
}
