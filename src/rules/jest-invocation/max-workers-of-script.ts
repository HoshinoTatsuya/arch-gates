import type TS from 'typescript';

import { ts } from '../../ast/typescript-api';

import { JEST_PROJECTS_PROPERTY } from '../jest-projects-property.constant';

/**
 * `maxWorkers` of a JS/TS jest configuration by AST: the value is the SINGLE
 * `maxWorkers` property with a numeric literal. The previous regular expression took the first
 * text match, including one from a comment (`// was maxWorkers: 2` with
 * `maxWorkers: '100%'` counted as a ceiling of 2 — a false green), and
 * rejected expressions. Several properties or a non-literal mean the value is not
 * determined: its text is returned, and the ceiling does not count.
 *
 * The walk does not go under `projects` (JEST_PROJECTS_PROPERTY): jest ignores the `maxWorkers`
 * of a project. Previously a root `maxWorkers: 2` next to
 * `projects: [{ maxWorkers: 2 }]` gave three properties, the text "2, 2, 2" and
 * a false refusal; and a single `maxWorkers` only in a project would count as a ceiling
 * that jest does not apply.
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
