import type { SqlStatement } from '../types/sql-statement.type';
import { DOLLAR_BODY_PLACEHOLDER } from './dollar-body-placeholder.constant';

/**
 * Операторы SQL-текста по `;` верхнего уровня — так, как их разделит сервер.
 *
 * Мигратор отдаёт серверу кусок между `--> statement-breakpoint` целиком, и в
 * куске бывает несколько операторов (шапка-комментарий и CREATE, DO и его
 * `;`), поэтому деление по одним разрывам drizzle-kit не годится.
 *
 * Комментарии (`--` до конца строки и вложенные `/* … *\/`) вырезаются.
 * Содержимое строк ('…' с удвоенной кавычкой, E'…' с обратной косой) в
 * `masked` заменяется на `''`, тела в долларовых кавычках ($$…$$, $tag$…$tag$)
 * — на `$body$`. Идентификаторы в двойных кавычках сохраняются: по ним
 * называются объекты.
 *
 * Незакрытая строка, идентификатор, тело или комментарий — исключение: разбор,
 * который не понял текст, не отвечает «операторов нет».
 *
 * `literals` и `bodies` — содержимое вынутых строк (кавычки сняты, удвоение
 * раскрыто) и тел в порядке появления в `masked`; `offset` — позиция первого
 * символа оператора в `sql`.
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

  /** Позиция закрывающей кавычки с учётом удвоения (и обратной косой в E'…'). */
  const closingQuote = (from: number, quote: string, backslashEscapes: boolean): number => {
    let index = from;
    for (;;) {
      if (index >= sql.length) {
        throw new Error(`незакрытый литерал ${quote}…`);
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
        throw new Error('незакрытый комментарий /*');
      }
      index = cursor;
      text += ' ';
      masked += ' ';
    } else if (char === "'") {
      // E'…' — строка с экранированием обратной косой: E сразу перед кавычкой и
      // не хвост идентификатора.
      const backslashEscapes = /[Ee]/.test(sql[index - 1] ?? '') && !isIdentifierChar(sql[index - 2]);
      const end = closingQuote(index + 1, "'", backslashEscapes);
      const content = sql.slice(index + 1, end);
      literals.push(
        backslashEscapes
          ? content.replace(/\\(.)|''/g, (_pair, escaped: string | undefined) => escaped ?? "'")
          : content.replace(/''/g, "'"),
      );
      text += sql.slice(index, end + 1);
      // Префикс E — часть литерала: в masked он уходит вместе с содержимым.
      masked = `${backslashEscapes ? masked.slice(0, -1) : masked}''`;
      index = end + 1;
    } else if (char === '"') {
      const end = closingQuote(index + 1, '"', false);
      text += sql.slice(index, end + 1);
      masked += sql.slice(index, end + 1);
      index = end + 1;
    } else if (char === '$' && !isIdentifierChar(sql[index - 1])) {
      // $1 — параметр, а не тело: тег начинается с буквы или пуст.
      const tag = /^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(index))?.[0];
      if (tag === undefined) {
        text += char;
        masked += char;
        index += 1;
      } else {
        const end = sql.indexOf(tag, index + tag.length);
        if (end === -1) {
          throw new Error(`незакрытое тело ${tag}`);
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
