import { SINGLE_PER_TABLE_CONSTRAINT_KINDS } from './single-per-table-constraint-kinds.constant';
import { splitTopLevelCommas } from './split-top-level-commas';
import { SQL_IDENTIFIER_PATTERN } from './sql-identifier-pattern.constant';
import { sqlObjectName } from './sql-object-name';

/**
 * The content of the parentheses opened at `text[open]`, taking nested parentheses and
 * double-quoted identifiers into account; not closed — null.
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

/** What stands between the constraint kind and the parenthesis of its columns or expression. */
const LEAD_BEFORE_PARENTHESIS: Readonly<Record<string, RegExp>> = {
  unique: /^ ?(?:NULLS (?:NOT )?DISTINCT ?)?\(/i,
  foreign_key: /^ ?\(/,
  check: /^ ?\(/,
  exclude: /^(?: USING [A-Za-z_][A-Za-z0-9_]*)? ?\(/i,
};

/**
 * The object of an unnamed constraint for an allowlist key: Postgres will give it a name, and
 * the gate names it by its kind and by what it is placed on.
 *
 *  - PRIMARY KEY — `table.primary_key`: a table has one
 *    (SINGLE_PER_TABLE_CONSTRAINT_KINDS);
 *  - UNIQUE, FOREIGN KEY — `table.unique(a,b)`, `table.foreign_key(a)`:
 *    columns in sqlObjectName form, comma-separated without spaces;
 *  - CHECK, EXCLUDE — `table.check(<expression>)`: the text in parentheses without
 *    literals (they are taken out by splitSqlStatements, `'x'` → `''`) with spaces
 *    squeezed to one;
 *  - `UNIQUE USING INDEX i` — `table.unique(using index i)`.
 *
 * Before this form the key was the kind (`t.unique`): two `ADD UNIQUE` on one table
 * in one migration gave one key, and one allowlist entry covered both.
 *
 * `rest` is the text of the action right after the kind. `column` is the column to which
 * the constraint is attached in `ADD COLUMN` (there is no column list there). A list or
 * expression that is not parsed gives null: "could not name" does not become a similar
 * name.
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
