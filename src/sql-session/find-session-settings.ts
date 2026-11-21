import type TS from 'typescript';
import { asTsSourceFile } from '../ast/as-ts-source-file';
import { ts } from '../ast/typescript-api';
import type { ParsedSource } from '../types/parsed-source.type';

import { findSessionFormsInSql } from './find-session-forms-in-sql';
import { SQL_HOLE } from './sql-hole.constant';

/**
 * Сессионное состояние в тексте SQL рабочего кода TypeScript (класс —
 * `SESSION_SQL_FORMS`, разбор — `findSessionFormsInSql`). Под пулером в
 * режиме транзакций (PgBouncer, Odyssey) соединение после COMMIT достаётся
 * другому клиенту, и сессионное значение уезжает к нему: запрос без контекста
 * видит чужой арендатор. Правильная форма — `SET LOCAL` /
 * `set_config(…, true)` / `ON COMMIT DROP` / `pg_advisory_xact_lock` в той же
 * транзакции.
 *
 * Читаются строковые литералы, шаблоны и конкатенация `+`: то, чего в
 * исходнике не видно (подстановка `${…}`, операнд-не-строка), — дыра
 * `SQL_HOLE`, а не «безопасно»: `'SET app.x = ' + v` — находка, и шаблон
 * `${команда} app.x = ${v}` — тоже («не разобрано»). Шаблоны внутри
 * подстановок судятся отдельно. Строка — номер строки начала литерала или
 * выражения.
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
