import type TS from 'typescript';
import type { ParsedSource } from '../types/parsed-source.type';
import { asTsSourceFile } from './as-ts-source-file';
import { ts } from './typescript-api';

/**
 * Псевдонимы часов в файле: локальное имя → каноническое (`perf` →
 * `performance`, `hrtime` → `process.hrtime`, `now` → `Date.now`; `''` — имя
 * пространства импорта, которое снимается: `ph.performance.now` →
 * `performance.now`). Источники:
 *  - `import { performance as perf } from 'node:perf_hooks'`, `import * as ph`;
 *  - `import { hrtime } from 'node:process'`, `import proc from 'process'`;
 *  - `const { performance: p } = require('perf_hooks')`;
 *  - `const perf = performance`, `const now = Date.now`, `const { now } = Date`.
 * Прежде `perf.now()` и `hrtime.bigint()` замером не считались — спека мерила
 * длительность стенными часами мимо гейта. Затенение не разбирается: ошибка
 * только в сторону лишней находки, как у всего правила.
 */
export function collectClockAliases(parsed: ParsedSource): Map<string, string> {
  const source = asTsSourceFile(parsed);
  const aliases = new Map<string, string>();
  const MODULES: Readonly<Record<string, string>> = {
    perf_hooks: '',
    'node:perf_hooks': '',
    process: 'process',
    'node:process': 'process',
  };
  const ROOTS = new Set(['performance', 'process', 'Date']);
  /** Каноническое имя выражения (`perf.now` → `performance.now`) или `undefined`. */
  const canonicalOf = (expression: TS.Expression): string | undefined => {
    const text = expression
      .getText(source)
      .replace(/\s+|\?/g, '')
      .replace(/^(globalThis|global)\./, '');
    const [head = '', ...rest] = text.split('.');
    const mapped = aliases.get(head);
    const name = mapped === undefined ? text : [mapped, ...rest].filter(Boolean).join('.');
    return ROOTS.has(name.split('.')[0] ?? '') && /^[\w.]+$/.test(name) ? name : undefined;
  };
  const moduleOf = (expression: TS.Expression | undefined): string | undefined => {
    if (expression === undefined) {
      return undefined;
    }
    if (
      ts.isCallExpression(expression) &&
      ts.isIdentifier(expression.expression) &&
      expression.expression.text === 'require' &&
      expression.arguments[0] !== undefined &&
      ts.isStringLiteral(expression.arguments[0])
    ) {
      return MODULES[expression.arguments[0].text];
    }
    return undefined;
  };
  const bindFrom = (pattern: TS.ObjectBindingPattern, base: string): void => {
    for (const element of pattern.elements) {
      const property = element.propertyName ?? element.name;
      if (ts.isIdentifier(element.name) && (ts.isIdentifier(property) || ts.isStringLiteral(property))) {
        aliases.set(element.name.text, base === '' ? property.text : `${base}.${property.text}`);
      }
    }
  };
  const visit = (node: TS.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const base = MODULES[node.moduleSpecifier.text];
      const clause = node.importClause;
      if (base !== undefined && clause !== undefined) {
        if (clause.name !== undefined) {
          aliases.set(clause.name.text, base === '' ? '' : base);
        }
        const bindings = clause.namedBindings;
        if (bindings !== undefined && ts.isNamespaceImport(bindings)) {
          aliases.set(bindings.name.text, base);
        } else if (bindings !== undefined) {
          for (const element of bindings.elements) {
            const imported = (element.propertyName ?? element.name).text;
            aliases.set(element.name.text, base === '' ? imported : `${base}.${imported}`);
          }
        }
      }
    }
    if (ts.isVariableDeclaration(node) && node.initializer !== undefined) {
      const fromModule = moduleOf(node.initializer);
      const canonical = fromModule ?? canonicalOf(node.initializer);
      if (canonical !== undefined) {
        if (ts.isIdentifier(node.name)) {
          aliases.set(node.name.text, canonical);
        } else if (ts.isObjectBindingPattern(node.name)) {
          bindFrom(node.name, canonical);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return aliases;
}
