import ts from 'typescript';

import { listTopLevelDeclarations } from './list-top-level-declarations';

const parse = (text: string): ts.SourceFile =>
  ts.createSourceFile('probe.ts', text, ts.ScriptTarget.Latest, true);

/**
 * Мера и «одной сущности на файл», и храповика унаследованных слоёв. В
 * фикстурах — и сущности, и НЕ-сущности (импорт, экспорт по имени,
 * выражение верхнего уровня): на одних сущностях реализация «считать все
 * операторы» тоже зелёная.
 */
describe('сущности верхнего уровня', () => {
  it('объявления считаются каждое, импорт и экспорт по имени — нет', () => {
    const source = [
      "import { A } from './a';",
      'export const one = 1, two = 2;',
      'export class Service {}',
      'function helper(): void {}',
      'export type Shape = { a: number };',
      'export { helper };',
      'console.log(A);',
    ].join('\n');

    expect(listTopLevelDeclarations(parse(source))).toEqual([
      'const:one',
      'const:two',
      'class:Service',
      'function:helper',
      'type:Shape',
    ]);
  });

  it('экспорт по умолчанию выражением — сущность, по имени — нет', () => {
    // Ревью: `export default { a, b, c }` давал файлу ноль сущностей.
    expect(
      listTopLevelDeclarations(parse('export default { get: () => 1, put: () => 2, remove: () => 3 };')),
    ).toEqual(['default:ObjectLiteralExpression']);
    expect(listTopLevelDeclarations(parse('export = () => 1;'))).toEqual(['default:ArrowFunction']);
    expect(listTopLevelDeclarations(parse('const client = {};\nexport default client;'))).toEqual([
      'const:client',
    ]);
  });
});

/** Аудит 15.11.2026: каждая сигнатура перегрузки считалась отдельной сущностью. */
describe('сущности верхнего уровня: перегрузки', () => {
  it('сигнатуры и реализация одного имени — одна функция; другое имя — вторая', () => {
    const source = [
      'export function f(a: string): string;',
      'export function f(a: number): number;',
      'export function f(a: unknown): unknown { return a; }',
      'declare function g(): void;',
      'declare function g(x: number): void;',
      'function h(): void {}',
    ].join('\n');
    expect(listTopLevelDeclarations(parse(source))).toEqual(['function:f', 'function:g', 'function:h']);
  });
});
