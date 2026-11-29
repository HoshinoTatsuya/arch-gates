import type { SqlStatement } from '../types/sql-statement.type';
import { DOLLAR_BODY_PLACEHOLDER } from './dollar-body-placeholder.constant';

/**
 * Statements of an SQL text by top-level `;` — the way the server splits them.
 *
 * The migrator sends the server a chunk between `--> statement-breakpoint` as a whole, and a
 * chunk can hold several statements (a header comment and CREATE, DO and its
 * `;`), so splitting by drizzle-kit breakpoints alone does not work.
 *
 * Comments (`--` to the end of line and nested `/* … *\/`) are cut out.
 * The content of strings ('…' with a doubled quote, E'…' with a backslash) is
 * replaced with `''` in `masked`, dollar-quoted bodies ($$…$$, $tag$…$tag$)
 * with `$body$`. Double-quoted identifiers are kept: objects are
 * named by them.
 *
 * An unclosed string, identifier, body or comment is an exception: a parser
 * that did not understand the text does not answer "no statements".
 *
 * `literals` and `bodies` are the content of the taken-out strings (quotes removed, doubling
 * expanded) and bodies in order of appearance in `masked`; `offset` is the position of the first
 * character of the statement in `sql`.
 */
export function splitSqlStatements(sql: string): SqlStatement[] {
  const statements: SqlStatement[] = [];
  let text = '';
  let masked = '';
  let literals: string[] = [];
  let bodies: string[] = [];
  let offset = -1;

  const flush = (): void => {
    const statementText = text.replace(/\s+/g, ' ').trim();
    const statementMasked = masked.replace(/\s+/g, ' ').trim();
    if (statementMasked !== '') {
      statements.push({ text: statementText, masked: statementMasked, literals, bodies, offset });
    }
    text = '';
    masked = '';
    literals = [];
    bodies = [];
    offset = -1;
  };

  const isIdentifierChar = (char: string | undefined): boolean =>
    char !== undefined && /[A-Za-z0-9_$]/.test(char);

  /** Position of the closing quote, taking doubling into account (and the backslash in E'…'). */
  const closingQuote = (from: number, quote: string, backslashEscapes: boolean): number => {
    let index = from;
    for (;;) {
      if (index >= sql.length) {
        throw new Error(`unclosed literal ${quote}…`);
      }
      const char = sql[index];
      if (backslashEscapes && char === '\\') {
        index += 2;
      } else if (char === quote && sql[index + 1] === quote) {
        index += 2;
      } else if (char === quote) {
        return index;
      } else {
        index += 1;
      }
    }
  };

  let index = 0;
  while (index < sql.length) {
    const char = sql[index] ?? '';
    const next = sql[index + 1];
    const opensComment = (char === '-' && next === '-') || (char === '/' && next === '*');
    if (offset === -1 && !opensComment && char !== ';' && /\S/.test(char)) {
      offset = index;
    }

    if (char === '-' && next === '-') {
      const end = sql.indexOf('\n', index);
      index = end === -1 ? sql.length : end + 1;
      text += ' ';
      masked += ' ';
    } else if (char === '/' && next === '*') {
      let depth = 1;
      let cursor = index + 2;
      while (cursor < sql.length && depth > 0) {
        if (sql.startsWith('/*', cursor)) {
          depth += 1;
          cursor += 2;
        } else if (sql.startsWith('*/', cursor)) {
          depth -= 1;
          cursor += 2;
        } else {
          cursor += 1;
        }
      }
      if (depth > 0) {
        throw new Error('unclosed comment /*');
      }
      index = cursor;
      text += ' ';
      masked += ' ';
    } else if (char === "'") {
      // E'…' is a string with backslash escaping: E right before the quote and
      // not the tail of an identifier.
      const backslashEscapes = /[Ee]/.test(sql[index - 1] ?? '') && !isIdentifierChar(sql[index - 2]);
      const end = closingQuote(index + 1, "'", backslashEscapes);
      const content = sql.slice(index + 1, end);
      literals.push(
        backslashEscapes
          ? content.replace(/\\(.)|''/g, (_pair, escaped: string | undefined) => escaped ?? "'")
          : content.replace(/''/g, "'"),
      );
      text += sql.slice(index, end + 1);
      // The E prefix is part of the literal: in masked it goes away together with the content.
      masked = `${backslashEscapes ? masked.slice(0, -1) : masked}''`;
      index = end + 1;
    } else if (char === '"') {
      const end = closingQuote(index + 1, '"', false);
      text += sql.slice(index, end + 1);
      masked += sql.slice(index, end + 1);
      index = end + 1;
    } else if (char === '$' && !isIdentifierChar(sql[index - 1])) {
      // $1 is a parameter, not a body: a tag starts with a letter or is empty.
      const tag = /^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(index))?.[0];
      if (tag === undefined) {
        text += char;
        masked += char;
        index += 1;
      } else {
        const end = sql.indexOf(tag, index + tag.length);
        if (end === -1) {
          throw new Error(`unclosed body ${tag}`);
        }
        text += sql.slice(index, end + tag.length);
        masked += DOLLAR_BODY_PLACEHOLDER;
        bodies.push(sql.slice(index + tag.length, end));
        index = end + tag.length;
      }
    } else if (char === ';') {
      flush();
      index += 1;
    } else {
      text += char;
      masked += char;
      index += 1;
    }
  }

  flush();
  return statements;
}
