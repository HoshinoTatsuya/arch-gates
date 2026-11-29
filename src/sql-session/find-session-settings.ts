import type TS from 'typescript';
import { asTsSourceFile } from '../ast/as-ts-source-file';
import { ts } from '../ast/typescript-api';
import type { ParsedSource } from '../types/parsed-source.type';

import { findSessionFormsInSql } from './find-session-forms-in-sql';
import { SQL_HOLE } from './sql-hole.constant';

/**
 * Session state in the SQL text of production TypeScript code (the class is
 * `SESSION_SQL_FORMS`, the parsing is `findSessionFormsInSql`). Under a pooler in
 * transaction mode (PgBouncer, Odyssey) the connection goes to another client after COMMIT,
 * and the session value moves to it: a query without context
 * sees another tenant. The correct form is `SET LOCAL` /
 * `set_config(…, true)` / `ON COMMIT DROP` / `pg_advisory_xact_lock` in the same
 * transaction.
 *
 * String literals, templates and `+` concatenation are read: what is not visible in the
 * source (a substitution `${…}`, a non-string operand) is a hole
 * `SQL_HOLE`, not "safe": `'SET app.x = ' + v` is a finding, and the template
 * `${command} app.x = ${v}` is one too ("not parsed"). Templates inside
 * substitutions are judged separately. The line is the line number of the start of the literal or
 * expression.
 */
export function findSessionSettings(
  parsed: ParsedSource,
): Array<{ line: number; form: string; text: string }> {
  const source = asTsSourceFile(parsed);
  const found: Array<{ line: number; form: string; text: string }> = [];
  const judge = (node: TS.Node, text: string): void => {
    for (const finding of findSessionFormsInSql(text)) {
      found.push({
        line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
        form: finding.form,
        text: finding.text.length > 80 ? `${finding.text.slice(0, 77)}…` : finding.text,
      });
    }
  };
  const textOf = (node: TS.Node): string | undefined => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      return node.text;
    }
    if (ts.isTemplateExpression(node)) {
      return node.head.text + node.templateSpans.map((span) => `${SQL_HOLE}${span.literal.text}`).join('');
    }
    return undefined;
  };
  const operandsOf = (node: TS.Expression): TS.Expression[] => {
    if (ts.isParenthesizedExpression(node)) {
      return operandsOf(node.expression);
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      return [...operandsOf(node.left), ...operandsOf(node.right)];
    }
    return [node];
  };
  const visitSpans = (node: TS.TemplateExpression): void => {
    for (const span of node.templateSpans) {
      visit(span.expression);
    }
  };
  const visit = (node: TS.Node): void => {
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const operands = operandsOf(node);
      if (operands.some((operand) => textOf(operand) !== undefined)) {
        judge(node, operands.map((operand) => textOf(operand) ?? SQL_HOLE).join(''));
        for (const operand of operands) {
          if (ts.isTemplateExpression(operand)) {
            visitSpans(operand);
          } else if (textOf(operand) === undefined) {
            visit(operand);
          }
        }
        return;
      }
    }
    if (ts.isTemplateExpression(node)) {
      judge(node, textOf(node) ?? '');
      visitSpans(node);
      return;
    }
    const text = textOf(node);
    if (text !== undefined) {
      judge(node, text);
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}
