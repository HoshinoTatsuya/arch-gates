import type TS from 'typescript';
import { asTsSourceFile } from '../ast/as-ts-source-file';
import { ts } from '../ast/typescript-api';
import type { ParsedSource } from '../types/parsed-source.type';

/**
 * The value of a numeric module constant from the AST: `const LOCK_MS = 3 * 60_000`,
 * references to other constants of the same file, a member of a constant object
 * (`TIMEOUTS.lock`), `as const`/parentheses/unary minus, `+ - * / %`.
 * A substitution, a call, an import are not evaluated: `null` with a reason. A gate
 * that "did not evaluate" and stayed silent would answer about a value it did not see.
 */
export function evaluateConstant(
  parsed: ParsedSource,
  path: string,
  name: string,
): { readonly value: number } | { readonly value: null; readonly reason: string } {
  const source = asTsSourceFile(parsed);
  const declarations = new Map<string, TS.Expression>();
  for (const statement of source.statements) {
    if (ts.isVariableStatement(statement) && (statement.declarationList.flags & ts.NodeFlags.Const) !== 0) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name) && declaration.initializer !== undefined) {
          declarations.set(declaration.name.text, declaration.initializer);
        }
      }
    }
  }
  const unwrap = (node: TS.Expression): TS.Expression => {
    let current = node;
    while (
      ts.isAsExpression(current) ||
      ts.isParenthesizedExpression(current) ||
      ts.isSatisfiesExpression(current)
    ) {
      current = current.expression;
    }
    return current;
  };
  const visiting = new Set<string>();
  const evaluate = (node: TS.Expression): number | string => {
    const current = unwrap(node);
    if (ts.isNumericLiteral(current)) {
      return Number(current.text);
    }
    if (ts.isPrefixUnaryExpression(current) && current.operator === ts.SyntaxKind.MinusToken) {
      const inner = evaluate(current.operand);
      return typeof inner === 'number' ? -inner : inner;
    }
    if (ts.isBinaryExpression(current)) {
      const left = evaluate(current.left);
      const right = evaluate(current.right);
      if (typeof left === 'string') {
        return left;
      }
      if (typeof right === 'string') {
        return right;
      }
      switch (current.operatorToken.kind) {
        case ts.SyntaxKind.PlusToken:
          return left + right;
        case ts.SyntaxKind.MinusToken:
          return left - right;
        case ts.SyntaxKind.AsteriskToken:
          return left * right;
        case ts.SyntaxKind.SlashToken:
          return left / right;
        case ts.SyntaxKind.PercentToken:
          return left % right;
        default:
          return `operator ${current.operatorToken.getText(source)} is not evaluated`;
      }
    }
    if (ts.isIdentifier(current) || ts.isPropertyAccessExpression(current)) {
      return resolve(current.getText(source));
    }
    return `"${current.getText(source)}" is not evaluated`;
  };
  const resolve = (name: string): number | string => {
    if (visiting.has(name)) {
      return `reference cycle through ${name}`;
    }
    const [head = '', ...members] = name.split('.');
    let node = declarations.get(head);
    for (const member of members) {
      const object = node === undefined ? undefined : unwrap(node);
      if (object === undefined || !ts.isObjectLiteralExpression(object)) {
        return `${name}: not a constant object of this file`;
      }
      const property = object.properties.find(
        (candidate): candidate is TS.PropertyAssignment =>
          ts.isPropertyAssignment(candidate) &&
          (ts.isIdentifier(candidate.name) || ts.isStringLiteral(candidate.name)) &&
          candidate.name.text === member,
      );
      node = property?.initializer;
    }
    if (node === undefined) {
      return `${name}: no constant in ${path}`;
    }
    visiting.add(name);
    try {
      return evaluate(node);
    } finally {
      visiting.delete(name);
    }
  };
  const result = resolve(name);
  return typeof result === 'number' && Number.isFinite(result)
    ? { value: result }
    : { value: null, reason: typeof result === 'string' ? result : `${name}: not a finite number` };
}
