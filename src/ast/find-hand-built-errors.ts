import type TS from 'typescript';
import { toPosixRelative } from '../files/to-posix-relative';
import type { ParsedSource } from '../types/parsed-source.type';
import type { TypeProgram } from '../types/type-program.type';
import { asTsProgram } from './as-ts-program';
import { asTsSourceFile } from './as-ts-source-file';
import { ts } from './typescript-api';

/** Потомок ли тип `Error` из стандартной библиотеки — по цепочке предков, а не по имени. */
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
 * `Reflect.construct(Класс, аргументы[, newTarget])` из стандартной библиотеки:
 * тип вызова — `any`, и проверка «тип результата — потомок Error» его не видит,
 * хотя это тот же `new Класс(…)`. Класс — `newTarget`, если он передан (его
 * прототип получит объект), иначе первый аргумент; ошибка — если его
 * конструктор возвращает потомка Error. Свой объект с именем `Reflect` не
 * считается: метод обязан быть объявлен в lib.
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

/** Имя члена объектного литерала (`run() {}`, `run: () => …`, `get run()`) или `undefined`. */
const literalMemberName = (node: TS.Node): string | undefined =>
  (ts.isMethodDeclaration(node) ||
    ts.isPropertyAssignment(node) ||
    ts.isGetAccessorDeclaration(node) ||
    ts.isSetAccessorDeclaration(node)) &&
  ts.isObjectLiteralExpression(node.parent)
    ? node.name.getText()
    : undefined;

/** Узлы, через которые литерал остаётся «тем же значением»: имя пути не рвётся. */
const keepsLiteralPath = (node: TS.Node): boolean =>
  ts.isObjectLiteralExpression(node) ||
  ts.isArrayLiteralExpression(node) ||
  ts.isParenthesizedExpression(node) ||
  ts.isAsExpression(node) ||
  ts.isSatisfiesExpression(node) ||
  ts.isTypeAssertionExpression(node);

/**
 * Где построена ошибка: `Класс.метод`, имя функции или константы модуля,
 * член объектного литерала модуля, `(модуль)`.
 *
 * Член объектного литерала (0.5.0) называется путём от того, чем литерал
 * является: константа модуля — `handlers.run` (вложенный — `handlers.jobs.run`),
 * `export default {…}` — `default.run`, литерал без имени (аргумент вызова на
 * уровне модуля, `module.exports = {…}`) — `<литерал>.run`. Прежде такая
 * ошибка называлась `(модуль)` — одним местом на все литералы файла, — или
 * именем константы без члена. Литерал ВНУТРИ функции или члена класса
 * по-прежнему называется ими (`Класс.метод`, имя функции): там место уже
 * определено, и имена мест в допущениях не меняются.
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
      return `${current.parent.name?.text ?? '(класс)'}.${member}`;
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
        // Внутренний литерал стал значением внутри члена внешнего: место —
        // член внешнего литерала, путь начинается заново.
        path.length = 0;
        pathOpen = true;
      }
      path.unshift(member);
    } else if (path.length > 0 && !keepsLiteralPath(current)) {
      // Литерал стал частью другого выражения (аргумент вызова, присваивание):
      // дальше имя пути — не имя литерала.
      pathOpen = false;
    }
  }
  return path.length > 0 ? ['<литерал>', ...path].join('.') : '(модуль)';
};

/**
 * Ошибки, построенные руками (`Error` и любой его потомок), по файлам и местам:
 * файл (от корня) → место → число. Класс узнаётся по ТИПУ компилятора:
 * подкласс, псевдоним (`const A = Error`), вызов без `new` (`Error('x')`) и
 * `Reflect.construct(Error, …)` — те же находки.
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
