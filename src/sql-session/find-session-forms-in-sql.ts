import { splitSqlStatements } from '../migrations/split-sql-statements';
import type { SessionSqlFinding } from '../types/session-sql-finding.type';
import { permissiveSessionForm } from './permissive-session-form';
import { SESSION_SQL_FORMS } from './session-sql-forms.constant';
import { sessionStatementForms } from './session-statement-forms';
import { sqlCallArguments } from './sql-call-arguments';
import { SQL_HOLE } from './sql-hole.constant';
import { unquoteSqlIdentifiers } from './unquote-sql-identifiers';

/**
 * Session state in SQL text (the class is `SESSION_SQL_FORMS`). The text
 * is split into statements by the same parser as migrations (`splitSqlStatements`):
 * comments and the content of strings do not get judged (`SELECT '--'; SET …` does not
 * hide the SET, `SELECT 'SET x'` is not a setting). The bodies of DO and functions are judged as
 * code (and `EXECUTE` of a string or of `format(…)` in them as SQL), data bodies
 * (`SELECT $$…$$`) are not. A substitution is `SQL_HOLE`.
 *
 * Text that did not parse is a "not parsed" finding if at least one of its
 * readings carries a form of the class (`permissiveSessionForm`); prose with an apostrophe
 * is not. `EXECUTE` in a body without a string (`EXECUTE s`) is "not parsed": the gate does not see what
 * gets executed.
 */
export function findSessionFormsInSql(sql: string): SessionSqlFinding[] {
  const findings: SessionSqlFinding[] = [];
  const shown = (text: string): string => text.replaceAll(SQL_HOLE, '?').replace(/\s+/g, ' ').trim();
  const push = (form: string, text: string, offset: number): void => {
    if (
      !findings.some((found) => found.form === form && found.offset === offset && found.text === shown(text))
    ) {
      findings.push({ form, text: shown(text), offset });
    }
  };
  /** The content of the string that stands as `''` in the code at position `at`. */
  const literalAt = (code: string, literals: readonly string[], at: number): string | undefined =>
    literals[code.slice(0, at).split("''").length - 1];

  const visit = (text: string, outer: number | undefined, inBody: boolean): void => {
    let statements: ReturnType<typeof splitSqlStatements>;
    try {
      statements = splitSqlStatements(text);
    } catch (error) {
      const candidate = permissiveSessionForm(text);
      if (candidate !== undefined) {
        push(
          `not parsed (${(error as Error).message}), looks like "${candidate.form}"`,
          candidate.text,
          outer ?? 0,
        );
      }
      return;
    }
    for (const statement of statements) {
      const at = outer ?? statement.offset;
      const code = unquoteSqlIdentifiers(statement.masked);
      for (const form of sessionStatementForms(code)) {
        push(form, statement.text, at);
      }
      for (const { form, pattern } of SESSION_SQL_FORMS.functions) {
        if (pattern.test(code)) {
          push(form, statement.text, at);
        }
      }
      const setConfig = SESSION_SQL_FORMS.setConfig;
      for (const match of code.matchAll(new RegExp(setConfig.call.source, `${setConfig.call.flags}g`))) {
        const args = sqlCallArguments(code, match.index + match[0].length - 1);
        const isLocal = args?.length === 3 ? args[2] : undefined;
        if (isLocal === undefined) {
          push(`not parsed: a set_config call`, statement.text, at);
          continue;
        }
        const proven =
          setConfig.isLocalTrue.test(isLocal.text) ||
          (setConfig.isLocalText.test(isLocal.text) &&
            setConfig.trueText.test(literalAt(code, statement.literals, isLocal.start) ?? ''));
        if (!proven) {
          push(setConfig.form, statement.text, at);
        }
      }
      if (SESSION_SQL_FORMS.codeBodies.test(code)) {
        for (const body of statement.bodies) {
          visit(body, at, true);
        }
        for (const match of code.matchAll(/\bAS\s+''/gi)) {
          visit(literalAt(code, statement.literals, match.index + match[0].length - 2) ?? '', at, true);
        }
      }
      if (inBody) {
        for (const match of code.matchAll(/\bEXECUTE\s+/gi)) {
          const start = match.index + match[0].length;
          const rest = code.slice(start).split(/\b(?:USING|INTO)\b/i)[0] ?? '';
          let dynamic = '';
          let seen = false;
          let depth = 0;
          let from = 0;
          const operand = (end: number): void => {
            const raw = rest.slice(from, end);
            const piece = raw.trim();
            const position = start + from + (raw.length - raw.trimStart().length);
            if (/^''(?:\s*::\s*\w+)?$/.test(piece)) {
              dynamic += literalAt(code, statement.literals, position) ?? SQL_HOLE;
              seen = true;
              return;
            }
            const format = /^format\s*\(/i.exec(piece);
            const template =
              format === null ? undefined : sqlCallArguments(code, position + format[0].length - 1)?.[0];
            if (template !== undefined && /^''$/.test(template.text)) {
              const pattern = literalAt(code, statement.literals, template.start) ?? '';
              dynamic += pattern.replace(/%(?:\d+\$)?-?\d*[sIL]/g, SQL_HOLE).replaceAll('%%', '%');
              seen = true;
              return;
            }
            dynamic += SQL_HOLE;
          };
          for (let i = 0; i < rest.length; i += 1) {
            const char = rest[i];
            if (char === '(') {
              depth += 1;
            } else if (char === ')') {
              depth -= 1;
            } else if (char === '|' && rest[i + 1] === '|' && depth === 0) {
              operand(i);
              from = i + 2;
              i += 1;
            }
          }
          operand(rest.length);
          if (seen) {
            visit(dynamic, at, false);
          } else {
            push(
              'not parsed: EXECUTE without a string — what gets executed is not visible',
              statement.text,
              at,
            );
          }
        }
      }
    }
  };
  visit(sql, undefined, false);
  return findings;
}
