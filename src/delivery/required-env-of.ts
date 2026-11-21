import type TS from 'typescript';
import { asTsSourceFile } from '../ast/as-ts-source-file';
import { ts } from '../ast/typescript-api';
import type { ParsedSource } from '../types/parsed-source.type';

/**
 * Обязательные переменные окружения из ВАЛИДАТОРА — по AST константы `symbol`,
 * а не списком в гейте (дубль разошёлся бы с валидатором тем же способом, каким
 * артефакты разошлись с кодом):
 *  - массив строк (`['DATABASE_URL', 'REDIS_URL'] as const`);
 *  - объект (`{ DATABASE_URL: z.string() }`) и вызов с объектом (`z.object({…})`,
 *    `Joi.object({…}).required()`): имена — ключи, без тех, чьё значение
 *    `.optional()`, `.default(…)`, `.nullish()` — они не обязательны.
 * Константы нет или форма не та — отказ с причиной.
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
    throw new Error(`${source.fileName}: константы ${symbol} нет`);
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
        throw new Error(`${source.fileName}: ${symbol} — элемент «${element.getText(source)}» не строка`);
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
          `${source.fileName}: ${symbol} — свойство «${property.getText(source)}» не разобрано`,
        );
      }
      return /\.(?:optional|nullish|default)\s*\(/.test(property.initializer.getText(source))
        ? []
        : [property.name.text];
    });
  }
  throw new Error(`${source.fileName}: ${symbol} — не массив строк и не объект схемы`);
}
