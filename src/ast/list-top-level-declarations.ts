import type { ParsedSource } from '../types/parsed-source.type';
import { asTsSourceFile } from './as-ts-source-file';
import { ts } from './typescript-api';

/**
 * Имена сущностей верхнего уровня в файле: классы, интерфейсы, типы, enum'ы,
 * функции, пространства имён и каждая переменная/константа. Экспорт не
 * учитывается намеренно: приватный помощник рядом с классом — это вторая
 * сущность в файле, и правило «один файл — одна сущность» про неё тоже.
 *
 * `export default <выражение>` и `export = <выражение>` — тоже сущность
 * (`default:…`), если выражение не просто имя: объект, стрелка или вызов в
 * экспорте по умолчанию — код, у которого нет своего объявления. Прежний счёт
 * давал такому файлу НОЛЬ сущностей (в реальной эксплуатации клиент из трёх
 * функций `export default { a, b, c }` прошёл и храповик унаследованных слоёв,
 * и «одну сущность на файл»). `export default Имя` новой
 * сущности не вводит: имя объявлено в файле (и уже посчитано) или
 * импортировано — тогда это реэкспорт, и его судит import-style.spec.ts.
 */
export function listTopLevelDeclarations(parsed: ParsedSource): string[] {
  const sourceFile = asTsSourceFile(parsed);
  const names: string[] = [];
  /**
   * Перегрузки — одна функция: сигнатуры `function f(a: string): void;` и
   * реализация под одним именем — одна сущность. Прежде каждая сигнатура
   * считалась отдельной, и функция с двумя перегрузками давала «три сущности».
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
