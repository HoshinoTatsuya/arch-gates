import type TS from 'typescript';
import { asTsSourceFile } from '../ast/as-ts-source-file';
import { ts } from '../ast/typescript-api';
import type { ParsedSource } from '../types/parsed-source.type';

/**
 * Required environment variables from the VALIDATOR, read from the AST of the constant `symbol`,
 * not from a list in the gate (a duplicate would diverge from the validator the same way
 * the artifacts diverged from the code):
 *  - an array of strings (`['DATABASE_URL', 'REDIS_URL'] as const`);
 *  - an object (`{ DATABASE_URL: z.string() }`) and a call with an object (`z.object({…})`,
 *    `Joi.object({…}).required()`): the names are the keys, except those whose value is
 *    `.optional()`, `.default(…)`, `.nullish()`: they are not required.
 * No constant or the wrong shape is a refusal with a reason.
 */
export function requiredEnvOf(parsed: ParsedSource, symbol: string): readonly string[] {
  const source = asTsSourceFile(parsed);
  let initializer: TS.Expression | undefined;
  for (const statement of source.statements) {
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name) && declaration.name.text === symbol) {
          initializer = declaration.initializer;
        }
      }
    }
  }
  if (initializer === undefined) {
    throw new Error(`${source.fileName}: no constant ${symbol}`);
  }
  let node: TS.Expression = initializer;
  for (;;) {
    if (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node)) {
      node = node.expression;
    } else if (ts.isCallExpression(node)) {
      const objectArgument = node.arguments.find(ts.isObjectLiteralExpression);
      if (objectArgument !== undefined) {
        node = objectArgument;
        break;
      }
      if (!ts.isPropertyAccessExpression(node.expression)) {
        break;
      }
      node = node.expression.expression;
    } else {
      break;
    }
  }
  if (ts.isArrayLiteralExpression(node)) {
    return node.elements.map((element) => {
      if (!ts.isStringLiteral(element) && !ts.isNoSubstitutionTemplateLiteral(element)) {
        throw new Error(
          `${source.fileName}: ${symbol}: element "${element.getText(source)}" is not a string`,
        );
      }
      return element.text;
    });
  }
  if (ts.isObjectLiteralExpression(node)) {
    return node.properties.flatMap((property) => {
      if (
        !ts.isPropertyAssignment(property) ||
        !(ts.isIdentifier(property.name) || ts.isStringLiteral(property.name))
      ) {
        throw new Error(
          `${source.fileName}: ${symbol}: property "${property.getText(source)}" is not parsed`,
        );
      }
      return /\.(?:optional|nullish|default)\s*\(/.test(property.initializer.getText(source))
        ? []
        : [property.name.text];
    });
  }
  throw new Error(`${source.fileName}: ${symbol} is neither an array of strings nor a schema object`);
}
