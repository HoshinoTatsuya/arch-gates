import type TS from 'typescript';

import { ts } from '../../ast/typescript-api';

import { JEST_PROJECTS_PROPERTY } from '../jest-projects-property.constant';

/**
 * `maxWorkers` JS/TS-конфигурации jest по AST: значение — ЕДИНСТВЕННОЕ
 * свойство `maxWorkers` с числовым литералом. Прежняя регулярка брала первое
 * совпадение текста, в том числе из комментария (`// было maxWorkers: 2` при
 * `maxWorkers: '100%'` засчитывалось как потолок 2 — ложно-зелёный), и
 * браковала выражения. Несколько свойств или не-литерал — значение не
 * определено: возвращается его текст, и потолок не засчитывается.
 *
 * Под `projects` (JEST_PROJECTS_PROPERTY) обход не заходит: `maxWorkers`
 * проекта jest игнорирует. Прежде корневое `maxWorkers: 2` рядом с
 * `projects: [{ maxWorkers: 2 }]` давало три свойства, текст «2, 2, 2» и
 * ложный отказ; а одно `maxWorkers` только в проекте засчитывалось бы потолком,
 * которого jest не применяет.
 */
export function maxWorkersOfScript(file: string, text: string): unknown {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const found: TS.Expression[] = [];
  const visit = (node: TS.Node): void => {
    if (
      ts.isPropertyAssignment(node) &&
      (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)) &&
      node.name.text === 'maxWorkers'
    ) {
      found.push(node.initializer);
    }
    if (
      ts.isPropertyAssignment(node) &&
      (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)) &&
      node.name.text === JEST_PROJECTS_PROPERTY
    ) {
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  if (found.length === 0) {
    return undefined;
  }
  const [only] = found;
  if (found.length === 1 && only !== undefined && ts.isNumericLiteral(only)) {
    return only.text;
  }
  return found.map((expression) => expression.getText(source)).join(', ');
}
