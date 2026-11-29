import type TS from 'typescript';
import type { ParsedSource } from '../types/parsed-source.type';
import type { WallClockInterval } from '../types/wall-clock-interval.type';
import { asTsSourceFile } from './as-ts-source-file';
import { collectClockAliases } from './collect-clock-aliases';
import { TEMPORAL_NOW_NON_READINGS } from './temporal-now-non-readings.constant';
import { ts } from './typescript-api';

/**
 * Places where code compares TWO readings of the real clock: a difference, ordering
 * (`<`, `<=`, `>`, `>=`), equality (`===`, `!==`, `==`, `!=`), a jest matcher
 * (`toBe`, `toEqual`, `toStrictEqual`, `toBeCloseTo`, ordering) with readings
 * on both sides, a call of a clock-reading function with a reading in an argument,
 * `process.hrtime(start)`, comparison of Temporal moments (`a.since(b)`,
 * `a.until(b)`, `a.equals(b)`, `Temporal.Instant.compare(a, b)`). A measurement by
 * itself: `performance.measure(…)`, `.duration` of an entry from
 * `performance.getEntries*()`, `console.timeEnd`/`console.timeLog` (they print
 * the duration since `console.time`; one finding per measurement, at `timeEnd`).
 * That is exactly measuring a duration, and measuring a duration on a busy machine
 * is a flake: the upper bound is green while the machine is idle. Equality of two readings
 * is the same flake from the other side: "the clock did not move during the step" holds
 * while the machine is fast.
 *
 * A reading is a value that is itself a moment in time: `Date.now()`,
 * `new Date()` without arguments, `performance.now()`, `performance.timeOrigin`,
 * `performance.mark(…)` (and its `.startTime`), `process.hrtime()`,
 * `process.uptime()`, `Temporal.Now.*()` (and `.epochMilliseconds`/
 * `.epochNanoseconds` of such a moment); a name such a value is
 * assigned to; `.getTime()` and `.valueOf()` of a reading; a reading shifted by
 * a NON-reading (`Date.now() + 1_000` is a deadline, also a moment) or
 * `performance.timeOrigin + performance.now()` (an absolute moment); a call of a
 * function that returns a reading. All of it transitively.
 *
 * NOT a reading is what merely contains a moment: a fixture object with
 * the field `createdAt: new Date()`, a builder that reads the clock inside.
 * A broad "depends on the clock" gave hundreds of hits on fixtures, and a gate
 * that goes red on honest code gets switched off. `Date.now() - DAY_MS` is the moment
 * "a day ago", not a measurement, and it does not flake. `jest.now()` is the fake clock,
 * moved by the spec itself.
 *
 * Names are matched across the whole file, ignoring scopes
 * (shadowing is deliberately not resolved): a variable with the same name in a neighbouring
 * block or a parameter with the same name also counts as a reading. The error here goes
 * only one way, an extra finding rather than a miss: a name becomes
 * a reading if AT LEAST ONE of its assignments is a reading. An extra hit
 * is cheaper than a miss: it requires an entry with a reason in the allowlist, while
 * a miss brings the flake back. Resolving scopes for precision would add
 * a second path (compiler symbols) and close nothing.
 */
export function findWallClockIntervals(parsed: ParsedSource): WallClockInterval[] {
  const source = asTsSourceFile(parsed);
  const clockCalls = new Set([
    'Date.now',
    'performance.now',
    'process.hrtime',
    'process.hrtime.bigint',
    'process.uptime',
    'performance.mark',
  ]);
  const comparisonOperators = new Set<TS.SyntaxKind>([
    ts.SyntaxKind.MinusToken,
    ts.SyntaxKind.LessThanToken,
    ts.SyntaxKind.LessThanEqualsToken,
    ts.SyntaxKind.GreaterThanToken,
    ts.SyntaxKind.GreaterThanEqualsToken,
    ts.SyntaxKind.EqualsEqualsEqualsToken,
    ts.SyntaxKind.ExclamationEqualsEqualsToken,
    ts.SyntaxKind.EqualsEqualsToken,
    ts.SyntaxKind.ExclamationEqualsToken,
  ]);
  const assignmentOperators = new Set<TS.SyntaxKind>([
    ts.SyntaxKind.EqualsToken,
    ts.SyntaxKind.PlusEqualsToken,
    ts.SyntaxKind.MinusEqualsToken,
  ]);
  const comparisonMatchers = new Set([
    'toBe',
    'toEqual',
    'toStrictEqual',
    'toBeCloseTo',
    'toBeLessThan',
    'toBeLessThanOrEqual',
    'toBeGreaterThan',
    'toBeGreaterThanOrEqual',
  ]);

  // `globalThis.performance?.now` and `performance.now` are the same call;
  // so is an alias (`perf.now`, `hrtime.bigint`) (collectClockAliases).
  const aliases = collectClockAliases(source);
  const calleeName = (expression: TS.Expression): string => {
    const text = expression
      .getText(source)
      .replace(/\s+|\?/g, '')
      .replace(/^(globalThis|global)\./, '');
    const [head = '', ...rest] = text.split('.');
    const mapped = aliases.get(head);
    return mapped === undefined ? text : [mapped, ...rest].filter(Boolean).join('.');
  };

  /**
   * A call of `Temporal.Now.instant()` and the other `Temporal.Now.*` (`Temporal.now` is
   * the name in early polyfills), except those that do not read the clock
   * (TEMPORAL_NOW_NON_READINGS).
   */
  const nonReadings: readonly string[] = TEMPORAL_NOW_NON_READINGS;
  const isTemporalNow = (name: string): boolean => {
    const member = /^Temporal\.[Nn]ow\.(\w+)$/.exec(name)?.[1];
    return member !== undefined && !nonReadings.includes(member);
  };

  const isClockRead = (node: TS.Node): boolean =>
    (ts.isCallExpression(node) &&
      (clockCalls.has(calleeName(node.expression)) || isTemporalNow(calleeName(node.expression)))) ||
    (ts.isPropertyAccessExpression(node) && calleeName(node) === 'performance.timeOrigin') ||
    (ts.isNewExpression(node) &&
      calleeName(node.expression) === 'Date' &&
      (node.arguments === undefined || node.arguments.length === 0));

  // A name in a declaration or property key position is not a value access.
  const isValueReference = (identifier: TS.Identifier): boolean => {
    const parent = identifier.parent;
    const isNamedDeclaration =
      ts.isPropertyAccessExpression(parent) ||
      ts.isPropertyAssignment(parent) ||
      ts.isPropertyDeclaration(parent) ||
      ts.isMethodDeclaration(parent) ||
      ts.isVariableDeclaration(parent) ||
      ts.isFunctionDeclaration(parent) ||
      ts.isParameter(parent) ||
      ts.isBindingElement(parent);
    return !(isNamedDeclaration && parent.name === identifier);
  };

  /** Fields that hold the same moment of a reading as a number. */
  const momentFields = new Set([
    'startTime',
    'epochMilliseconds',
    'epochNanoseconds',
    'epochMicroseconds',
    'epochSeconds',
  ]);
  /** Methods of Temporal moments that compare two moments. */
  const temporalComparisons = new Set(['since', 'until', 'equals']);
  const entryCalls = new Set([
    'performance.getEntries',
    'performance.getEntriesByName',
    'performance.getEntriesByType',
  ]);
  /** Names assigned entries of `performance.getEntries*()` or their list. */
  const entryNames = new Set<string>();

  const readings = new Set<string>();
  const readingFunctions = new Set<string>();
  const clockFunctions = new Set<string>();

  const unwrap = (node: TS.Expression): TS.Expression => {
    let current = node;
    while (
      ts.isParenthesizedExpression(current) ||
      ts.isAsExpression(current) ||
      ts.isNonNullExpression(current) ||
      ts.isTypeAssertionExpression(current) ||
      ts.isSatisfiesExpression(current)
    ) {
      current = current.expression;
    }
    return current;
  };

  const isReading = (node: TS.Expression): boolean => {
    const current = unwrap(node);
    if (isClockRead(current)) {
      return true;
    }
    if (ts.isIdentifier(current)) {
      return readings.has(current.text) && isValueReference(current);
    }
    if (ts.isPropertyAccessExpression(current) && momentFields.has(current.name.text)) {
      // `mark.startTime`, `instant.epochMilliseconds` are the same moment as a number.
      return isReading(current.expression);
    }
    if (ts.isCallExpression(current)) {
      const callee = current.expression;
      if (ts.isPropertyAccessExpression(callee) && ['getTime', 'valueOf'].includes(callee.name.text)) {
        return isReading(callee.expression);
      }
      if (ts.isIdentifier(callee) && ['Number', 'BigInt'].includes(callee.text)) {
        // The element is taken by destructuring with an explicit check: a length check
        // does not narrow the type of an index access, and accessing `arguments[0]` in
        // strict mode stays "possibly undefined".
        const [argument] = current.arguments;
        return current.arguments.length === 1 && argument !== undefined && isReading(argument);
      }
      return ts.isIdentifier(callee) && readingFunctions.has(callee.text);
    }
    if (ts.isNewExpression(current) && calleeName(current.expression) === 'Date') {
      // `new Date` without parentheses has no arguments at all, hence `?? []`.
      const [argument] = current.arguments ?? [];
      if (current.arguments?.length === 1 && argument !== undefined) {
        return isReading(argument);
      }
    }
    if (ts.isBinaryExpression(current)) {
      const kind = current.operatorToken.kind;
      if (kind === ts.SyntaxKind.PlusToken) {
        const [left, right] = [isReading(current.left), isReading(current.right)];
        // A time origin plus a `performance.now()` reading is an absolute moment.
        const origin = [current.left, current.right].some(
          (side) => calleeName(unwrap(side)) === 'performance.timeOrigin',
        );
        return left !== right || (left && right && origin);
      }
      if (kind === ts.SyntaxKind.MinusToken) {
        // A reading minus a reading is a duration, not a moment.
        return isReading(current.left) && !isReading(current.right);
      }
    }
    return false;
  };

  const containsClockRead = (node: TS.Node): boolean =>
    isClockRead(node) || (ts.forEachChild(node, containsClockRead) ?? false);

  const returnedValue = (fn: TS.FunctionLikeDeclaration): TS.Expression | undefined => {
    if (fn.body === undefined) {
      return undefined;
    }
    if (!ts.isBlock(fn.body)) {
      return fn.body;
    }
    const [only] = fn.body.statements;
    return fn.body.statements.length === 1 && only && ts.isReturnStatement(only)
      ? only.expression
      : undefined;
  };

  /** An entry or a list of entries of `performance.getEntries*()` (with element selection). */
  const isPerformanceEntry = (node: TS.Expression): boolean => {
    const current = unwrap(node);
    if (ts.isIdentifier(current)) {
      return entryNames.has(current.text) && isValueReference(current);
    }
    if (ts.isElementAccessExpression(current)) {
      return isPerformanceEntry(current.expression);
    }
    if (ts.isCallExpression(current)) {
      if (entryCalls.has(calleeName(current.expression))) {
        return true;
      }
      const callee = current.expression;
      return (
        ts.isPropertyAccessExpression(callee) &&
        ['at', 'find', 'findLast', 'filter', 'pop', 'shift', 'slice'].includes(callee.name.text) &&
        isPerformanceEntry(callee.expression)
      );
    }
    return false;
  };

  const forOfSource = (declaration: TS.VariableDeclaration): TS.Expression | undefined => {
    const list = declaration.parent;
    return ts.isVariableDeclarationList(list) &&
      ts.isForOfStatement(list.parent) &&
      list.parent.initializer === list
      ? list.parent.expression
      : undefined;
  };

  const boundNames = (name: TS.BindingName): string[] =>
    ts.isIdentifier(name)
      ? [name.text]
      : name.elements.flatMap((element) => (ts.isBindingElement(element) ? boundNames(element.name) : []));

  type Binding =
    | { kind: 'value'; name: string; value: TS.Expression }
    | { kind: 'function'; name: string; fn: TS.FunctionLikeDeclaration };

  const bindings: Binding[] = [];
  const collectBindings = (node: TS.Node): void => {
    if (ts.isVariableDeclaration(node)) {
      // `const [m] = performance.getEntriesByName(…)`, `for (const e of performance.getEntries())`.
      const source = node.initializer ?? forOfSource(node);
      if (source !== undefined && isPerformanceEntry(source)) {
        for (const name of boundNames(node.name)) {
          entryNames.add(name);
        }
      }
    }
    if (ts.isVariableDeclaration(node) && node.initializer !== undefined) {
      const value = unwrap(node.initializer);
      if (ts.isIdentifier(node.name)) {
        bindings.push(
          ts.isArrowFunction(value) || ts.isFunctionExpression(value)
            ? { kind: 'function', name: node.name.text, fn: value }
            : { kind: 'value', name: node.name.text, value },
        );
      } else if (ts.isArrayBindingPattern(node.name) && ts.isArrayLiteralExpression(value)) {
        node.name.elements.forEach((element, index) => {
          const item = value.elements[index];
          if (ts.isBindingElement(element) && ts.isIdentifier(element.name) && item) {
            bindings.push({ kind: 'value', name: element.name.text, value: item });
          }
        });
      }
    } else if (ts.isFunctionDeclaration(node) && node.name) {
      bindings.push({ kind: 'function', name: node.name.text, fn: node });
    } else if (
      ts.isBinaryExpression(node) &&
      ts.isIdentifier(node.left) &&
      assignmentOperators.has(node.operatorToken.kind)
    ) {
      bindings.push({ kind: 'value', name: node.left.text, value: node.right });
    }
    ts.forEachChild(node, collectBindings);
  };
  collectBindings(source);

  for (const binding of bindings) {
    if (binding.kind === 'function' && binding.fn.body && containsClockRead(binding.fn.body)) {
      clockFunctions.add(binding.name);
    }
  }

  // Readings are transitive: `const copy = started` is a reading too.
  let grew = true;
  while (grew) {
    grew = false;
    for (const binding of bindings) {
      if (binding.kind === 'value' && !readings.has(binding.name)) {
        if (isReading(binding.value)) {
          readings.add(binding.name);
          grew = true;
        }
      } else if (binding.kind === 'function' && !readingFunctions.has(binding.name)) {
        const returned = returnedValue(binding.fn);
        if (returned !== undefined && isReading(returned)) {
          readingFunctions.add(binding.name);
          grew = true;
        }
      }
    }
  }

  // The `expect(…)` argument of a `.not` / `.resolves` / `.rejects` chain before the matcher.
  const expectedValue = (receiver: TS.Expression): TS.Expression | undefined => {
    let current = receiver;
    while (
      ts.isPropertyAccessExpression(current) &&
      ['not', 'resolves', 'rejects'].includes(current.name.text)
    ) {
      current = current.expression;
    }
    return ts.isCallExpression(current) &&
      ts.isIdentifier(current.expression) &&
      current.expression.text === 'expect'
      ? current.arguments[0]
      : undefined;
  };

  const isInterval = (node: TS.Node): boolean => {
    if (ts.isBinaryExpression(node) && comparisonOperators.has(node.operatorToken.kind)) {
      return isReading(node.left) && isReading(node.right);
    }
    if (
      ts.isPropertyAccessExpression(node) &&
      node.name.text === 'duration' &&
      !(ts.isCallExpression(node.parent) && node.parent.expression === node) &&
      isPerformanceEntry(node.expression)
    ) {
      // The duration of an entry measured earlier: the measurement itself (`performance.measure`)
      // could be in another file, while its result is compared here.
      return true;
    }
    if (!ts.isCallExpression(node)) {
      return false;
    }
    const callee = calleeName(node.expression);
    if (callee === 'process.hrtime') {
      // `process.hrtime(start)` returns a difference: that is a measurement by itself.
      return node.arguments.length > 0;
    }
    if (callee === 'performance.measure' || callee === 'console.timeEnd' || callee === 'console.timeLog') {
      return true;
    }
    if (/^Temporal\.\w+\.compare$/.test(callee)) {
      const [left, right] = node.arguments;
      return left !== undefined && right !== undefined && isReading(left) && isReading(right);
    }
    if (
      ts.isPropertyAccessExpression(node.expression) &&
      temporalComparisons.has(node.expression.name.text)
    ) {
      const [other] = node.arguments;
      return other !== undefined && isReading(node.expression.expression) && isReading(other);
    }
    if (ts.isIdentifier(node.expression) && clockFunctions.has(node.expression.text)) {
      // `elapsedSince(started)`: the function reads the clock and receives a reading
      // as an argument: the same difference hidden behind a helper.
      return node.arguments.some((argument) => isReading(argument));
    }
    if (ts.isPropertyAccessExpression(node.expression) && comparisonMatchers.has(node.expression.name.text)) {
      const actual = expectedValue(node.expression.expression);
      return (
        actual !== undefined && isReading(actual) && node.arguments.some((argument) => isReading(argument))
      );
    }
    return false;
  };

  const intervals: WallClockInterval[] = [];
  const visit = (node: TS.Node): void => {
    if (isInterval(node)) {
      intervals.push({
        line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
        text: node.getText(source).replace(/\s+/g, ' '),
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);

  return intervals;
}
