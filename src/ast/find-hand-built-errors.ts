import type TS from 'typescript';
import { toPosixRelative } from '../files/to-posix-relative';
import type { ParsedSource } from '../types/parsed-source.type';
import type { TypeProgram } from '../types/type-program.type';
import { asTsProgram } from './as-ts-program';
import { asTsSourceFile } from './as-ts-source-file';
import { ts } from './typescript-api';

/** Whether a type descends from the standard library `Error`: by the ancestor chain, not by name. */
const isErrorType = (
  program: TS.Program,
  checker: TS.TypeChecker,
  type: TS.Type,
  seen = new Set<TS.Type>(),
): boolean => {
  if (seen.has(type)) {
    return false;
  }
  seen.add(type);
  const symbol = type.getSymbol();
  if (
    symbol?.getName() === 'Error' &&
    (symbol.getDeclarations() ?? []).some((declaration) =>
      program.isSourceFileDefaultLibrary(declaration.getSourceFile()),
    )
  ) {
    return true;
  }
  const target = (type as TS.TypeReference).target ?? type;
  return target.isClassOrInterface()
    ? (checker.getBaseTypes(target) ?? []).some((base) => isErrorType(program, checker, base, seen))
    : false;
};

/**
 * `Reflect.construct(Class, args[, newTarget])` from the standard library:
 * the call type is `any`, and the check "the result type descends from Error" does not see it,
 * although it is the same `new Class(…)`. The class is `newTarget` if passed (its
 * prototype is given to the object), otherwise the first argument; it is an error if its
 * constructor returns a descendant of Error. A custom object named `Reflect` does not
 * count: the method must be declared in lib.
 */
const reflectConstructsError = (program: TS.Program, checker: TS.TypeChecker, node: TS.Node): boolean => {
  if (!ts.isCallExpression(node)) {
    return false;
  }
  const callee = node.expression;
  if (!ts.isPropertyAccessExpression(callee) || callee.name.text !== 'construct') {
    return false;
  }
  const fromLib = (checker.getSymbolAtLocation(callee)?.getDeclarations() ?? []).some(
    (declaration) =>
      program.isSourceFileDefaultLibrary(declaration.getSourceFile()) &&
      ts.findAncestor(declaration, ts.isModuleDeclaration)?.name.getText() === 'Reflect',
  );
  const [target, , newTarget] = node.arguments;
  const built = newTarget ?? target;
  return (
    fromLib &&
    built !== undefined &&
    checker
      .getTypeAtLocation(built)
      .getConstructSignatures()
      .some((signature) => isErrorType(program, checker, signature.getReturnType()))
  );
};

/** Member name of an object literal (`run() {}`, `run: () => …`, `get run()`) or `undefined`. */
const literalMemberName = (node: TS.Node): string | undefined =>
  (ts.isMethodDeclaration(node) ||
    ts.isPropertyAssignment(node) ||
    ts.isGetAccessorDeclaration(node) ||
    ts.isSetAccessorDeclaration(node)) &&
  ts.isObjectLiteralExpression(node.parent)
    ? node.name.getText()
    : undefined;

/** Nodes through which a literal stays "the same value": the path name is not broken. */
const keepsLiteralPath = (node: TS.Node): boolean =>
  ts.isObjectLiteralExpression(node) ||
  ts.isArrayLiteralExpression(node) ||
  ts.isParenthesizedExpression(node) ||
  ts.isAsExpression(node) ||
  ts.isSatisfiesExpression(node) ||
  ts.isTypeAssertionExpression(node);

/**
 * Where an error is built: `Class.method`, the name of a function or module constant,
 * a member of a module object literal, `(module)`.
 *
 * A member of an object literal (0.5.0) is named by the path from what the literal
 * is: a module constant gives `handlers.run` (nested: `handlers.jobs.run`),
 * `export default {…}` gives `default.run`, a literal without a name (a call argument at
 * module level, `module.exports = {…}`) gives `<literal>.run`. Previously such an
 * error was named `(module)` (one site for all literals of the file) or by
 * the constant name without the member. A literal INSIDE a function or class member
 * is still named by them (`Class.method`, the function name): there the site is already
 * determined, and the site names in allowances do not change.
 */
const siteOf = (node: TS.Node): string => {
  const path: string[] = [];
  let pathOpen = true;
  for (let current = node.parent; current !== undefined; current = current.parent) {
    if (
      (ts.isMethodDeclaration(current) ||
        ts.isPropertyDeclaration(current) ||
        ts.isGetAccessorDeclaration(current) ||
        ts.isSetAccessorDeclaration(current) ||
        ts.isConstructorDeclaration(current)) &&
      ts.isClassLike(current.parent)
    ) {
      const member = ts.isConstructorDeclaration(current) ? 'constructor' : current.name.getText();
      return `${current.parent.name?.text ?? '(class)'}.${member}`;
    }
    if (ts.isFunctionDeclaration(current) && current.name !== undefined) {
      return current.name.text;
    }
    if (
      ts.isVariableDeclaration(current) &&
      ts.isIdentifier(current.name) &&
      ts.isVariableStatement(current.parent.parent) &&
      ts.isSourceFile(current.parent.parent.parent)
    ) {
      return path.length > 0 && pathOpen ? [current.name.text, ...path].join('.') : current.name.text;
    }
    if (ts.isExportAssignment(current) && path.length > 0 && pathOpen) {
      return ['default', ...path].join('.');
    }
    const member = literalMemberName(current);
    if (member !== undefined) {
      if (!pathOpen) {
        // The inner literal became a value inside a member of the outer one: the site is
        // the member of the outer literal, the path starts again.
        path.length = 0;
        pathOpen = true;
      }
      path.unshift(member);
    } else if (path.length > 0 && !keepsLiteralPath(current)) {
      // The literal became part of another expression (call argument, assignment):
      // from here on the path name is not the literal's name.
      pathOpen = false;
    }
  }
  return path.length > 0 ? ['<literal>', ...path].join('.') : '(module)';
};

/**
 * Hand-built errors (`Error` and any descendant) by files and sites:
 * file (from the root) → site → count. The class is recognised by the compiler TYPE:
 * a subclass, an alias (`const A = Error`), a call without `new` (`Error('x')`) and
 * `Reflect.construct(Error, …)` give the same findings.
 */
export function findHandBuiltErrors(
  typeProgram: TypeProgram,
  root: string,
  files: readonly ParsedSource[],
): Map<string, Map<string, number>> {
  const program = asTsProgram(typeProgram);
  const checker = program.getTypeChecker();
  const found = new Map<string, Map<string, number>>();
  for (const sourceFile of files.map(asTsSourceFile)) {
    const file = toPosixRelative(root, sourceFile.fileName);
    const visit = (node: TS.Node): void => {
      const constructed =
        ts.isNewExpression(node) ||
        (ts.isCallExpression(node) &&
          checker.getTypeAtLocation(node.expression).getConstructSignatures().length > 0);
      if (
        (constructed && isErrorType(program, checker, checker.getTypeAtLocation(node))) ||
        reflectConstructsError(program, checker, node)
      ) {
        const sites = found.get(file) ?? new Map<string, number>();
        const site = siteOf(node);
        sites.set(site, (sites.get(site) ?? 0) + 1);
        found.set(file, sites);
      }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
  }
  return found;
}
