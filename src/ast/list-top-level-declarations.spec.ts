import ts from 'typescript';

import { listTopLevelDeclarations } from './list-top-level-declarations';

const parse = (text: string): ts.SourceFile =>
  ts.createSourceFile('probe.ts', text, ts.ScriptTarget.Latest, true);

/**
 * The measure of both "one entity per file" and the ratchet of inherited layers. The
 * fixtures contain both entities and NON-entities (an import, a named export,
 * a top-level expression): on entities alone the implementation "count all
 * statements" is green too.
 */
describe('top-level entities', () => {
  it('each declaration counts, an import and a named export do not', () => {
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

  it('a default export of an expression is an entity, a named one is not', () => {
    // Review: `export default { a, b, c }` gave the file zero entities.
    expect(
      listTopLevelDeclarations(parse('export default { get: () => 1, put: () => 2, remove: () => 3 };')),
    ).toEqual(['default:ObjectLiteralExpression']);
    expect(listTopLevelDeclarations(parse('export = () => 1;'))).toEqual(['default:ArrowFunction']);
    expect(listTopLevelDeclarations(parse('const client = {};\nexport default client;'))).toEqual([
      'const:client',
    ]);
  });
});

/** Audit of 15.11.2026: each overload signature counted as a separate entity. */
describe('top-level entities: overloads', () => {
  it('the signatures and the implementation of one name are one function; another name is a second', () => {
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
