import type TS from 'typescript';
import { asTsSourceFile } from '../ast/as-ts-source-file';
import { ts } from '../ast/typescript-api';
import type { ParsedSource } from '../types/parsed-source.type';

/**
 * Names of metrics declared in a file: prom-client (`new Counter({ name: 'x' })`,
 * `Gauge`, `Histogram`, `Summary`, including `client.Counter`) and OpenTelemetry
 * (`meter.createCounter('x')`, `createHistogram`, `createUpDownCounter`,
 * `createGauge`, `createObservable*`). A name that is not a literal (`name: PREFIX + 'x'`)
 * is `dynamic`: coverage of such a metric cannot be checked from code.
 */
export function findDeclaredMetrics(parsed: ParsedSource): {
  readonly names: readonly string[];
  readonly dynamic: readonly number[];
} {
  const source = asTsSourceFile(parsed);
  const names: string[] = [];
  const dynamic: number[] = [];
  const PROM = new Set(['Counter', 'Gauge', 'Histogram', 'Summary']);
  const OTEL =
    /^create(?:Counter|Histogram|UpDownCounter|Gauge|ObservableGauge|ObservableCounter|ObservableUpDownCounter)$/;
  const lineOf = (node: TS.Node): number =>
    source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
  const literal = (node: TS.Expression | undefined): string | undefined =>
    node !== undefined && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
      ? node.text
      : undefined;
  const visit = (node: TS.Node): void => {
    if (ts.isNewExpression(node)) {
      const callee = node.expression;
      const name = ts.isIdentifier(callee)
        ? callee.text
        : ts.isPropertyAccessExpression(callee)
          ? callee.name.text
          : '';
      const [options] = node.arguments ?? [];
      if (PROM.has(name) && options !== undefined && ts.isObjectLiteralExpression(options)) {
        const property = options.properties.find(
          (candidate): candidate is TS.PropertyAssignment =>
            ts.isPropertyAssignment(candidate) &&
            ts.isIdentifier(candidate.name) &&
            candidate.name.text === 'name',
        );
        if (property !== undefined) {
          const value = literal(property.initializer);
          if (value === undefined) {
            dynamic.push(lineOf(property));
          } else {
            names.push(value);
          }
        }
      }
    }
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      OTEL.test(node.expression.name.text)
    ) {
      const value = literal(node.arguments[0]);
      if (value === undefined) {
        dynamic.push(lineOf(node));
      } else {
        names.push(value);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { names, dynamic };
}
