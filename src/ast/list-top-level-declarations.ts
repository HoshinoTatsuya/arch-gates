import type { ParsedSource } from '../types/parsed-source.type';
import { asTsSourceFile } from './as-ts-source-file';
import { ts } from './typescript-api';

/**
 * Names of top-level entities in a file: classes, interfaces, types, enums,
 * functions, namespaces and every variable/constant. Exports are deliberately
 * not taken into account: a private helper next to a class is a second
 * entity in the file, and the rule "one file, one entity" covers it too.
 *
 * `export default <expression>` and `export = <expression>` are an entity too
 * (`default:…`) if the expression is not just a name: an object, an arrow or a call in
 * a default export is code that has no declaration of its own. The former count
 * gave such a file ZERO entities (in real use a client of three
 * functions `export default { a, b, c }` passed both the ratchet of inherited layers
 * and "one entity per file"). `export default Name` introduces no new
 * entity: the name is declared in the file (and already counted) or
 * imported, and then it is a re-export, judged by import-style.spec.ts.
 */
export function listTopLevelDeclarations(parsed: ParsedSource): string[] {
  const sourceFile = asTsSourceFile(parsed);
  const names: string[] = [];
  /**
   * Overloads are one function: the signatures `function f(a: string): void;` and
   * the implementation under one name are one entity. Previously each signature
   * counted separately, and a function with two overloads gave "three entities".
   */
  const functions = new Set<string>();

  for (const statement of sourceFile.statements) {
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        names.push(`const:${declaration.name.getText()}`);
      }
    } else if (ts.isClassDeclaration(statement)) {
      names.push(`class:${statement.name?.text ?? '<anonymous>'}`);
    } else if (ts.isInterfaceDeclaration(statement)) {
      names.push(`interface:${statement.name.text}`);
    } else if (ts.isTypeAliasDeclaration(statement)) {
      names.push(`type:${statement.name.text}`);
    } else if (ts.isEnumDeclaration(statement)) {
      names.push(`enum:${statement.name.text}`);
    } else if (ts.isFunctionDeclaration(statement)) {
      const name = `function:${statement.name?.text ?? '<anonymous>'}`;
      if (statement.name === undefined || !functions.has(name)) {
        names.push(name);
        functions.add(name);
      }
    } else if (ts.isModuleDeclaration(statement)) {
      names.push(`namespace:${statement.name.getText()}`);
    } else if (ts.isExportAssignment(statement) && !ts.isIdentifier(statement.expression)) {
      names.push(`default:${ts.SyntaxKind[statement.expression.kind]}`);
    }
  }

  return names;
}
