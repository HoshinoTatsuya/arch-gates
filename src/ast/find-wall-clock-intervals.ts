import type TS from 'typescript';
import type { ParsedSource } from '../types/parsed-source.type';
import type { WallClockInterval } from '../types/wall-clock-interval.type';
import { asTsSourceFile } from './as-ts-source-file';
import { collectClockAliases } from './collect-clock-aliases';
import { TEMPORAL_NOW_NON_READINGS } from './temporal-now-non-readings.constant';
import { ts } from './typescript-api';

/**
 * Места, где код сравнивает ДВА показания реальных часов: разность, порядок
 * (`<`, `<=`, `>`, `>=`), равенство (`===`, `!==`, `==`, `!=`), матчер jest
 * (`toBe`, `toEqual`, `toStrictEqual`, `toBeCloseTo`, порядок) с показаниями
 * по обе стороны, вызов читающей часы функции с показанием в аргументе,
 * `process.hrtime(начало)`, сравнение моментов Temporal (`a.since(b)`,
 * `a.until(b)`, `a.equals(b)`, `Temporal.Instant.compare(a, b)`). Замер сам по
 * себе — `performance.measure(…)`, `.duration` записи из
 * `performance.getEntries*()`, `console.timeEnd`/`console.timeLog` (печатают
 * длительность от `console.time`; находка — одна на замер, у `timeEnd`).
 * Это и есть замер длительности, а замер длительности на занятой машине —
 * флак: верхняя граница зелена, пока машина свободна. Равенство двух показаний
 * — тот же флак с другой стороны: «за время шага часы не сдвинулись» верно,
 * пока машина быстрая.
 *
 * Показание — значение, которое само есть момент времени: `Date.now()`,
 * `new Date()` без аргументов, `performance.now()`, `performance.timeOrigin`,
 * `performance.mark(…)` (и его `.startTime`), `process.hrtime()`,
 * `process.uptime()`, `Temporal.Now.*()` (и `.epochMilliseconds`/
 * `.epochNanoseconds` такого момента); имя, которому такое значение
 * присвоено; `.getTime()` и `.valueOf()` показания; показание, сдвинутое на
 * НЕ-показание (`Date.now() + 1_000` — дедлайн, тоже момент) или
 * `performance.timeOrigin + performance.now()` (абсолютный момент); вызов
 * функции, которая показание возвращает. Всё транзитивно.
 *
 * Показанием НЕ считается то, что момент лишь содержит: объект фикстуры с
 * полем `createdAt: new Date()`, построитель, внутри которого читаются часы.
 * Широкое «зависит от часов» давало сотни срабатываний на фикстурах, а гейт,
 * который краснеет на честном коде, отключат. `Date.now() - DAY_MS` — момент
 * «сутки назад», а не замер, и не флакает. `jest.now()` — поддельные часы, их
 * сдвигает сама спека.
 *
 * Имена сопоставляются по файлу целиком, без учёта областей видимости
 * (затенение не разбирается намеренно): одноимённая переменная в соседнем
 * блоке или параметр с тем же именем тоже сочтутся показанием. Ошибка здесь
 * только в одну сторону — лишняя находка, а не пропуск: имя становится
 * показанием, если ХОТЬ ОДНО его присваивание — показание. Лишнее срабатывание
 * дешевле пропуска — оно требует записи с причиной в списке допущений, а
 * пропуск возвращает флак. Разбор областей видимости ради точности добавил бы
 * второй путь (символы компилятора) и ничего не закрыл бы.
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

  // `globalThis.performance?.now` и `performance.now` — один и тот же вызов;
  // псевдоним (`perf.now`, `hrtime.bigint`) — тоже (collectClockAliases).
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
   * Вызов `Temporal.Now.instant()` и прочие `Temporal.Now.*` (`Temporal.now` —
   * имя ранних полифиллов), кроме тех, что часов не читают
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

  // Имя в позиции объявления или ключа свойства — не обращение к значению.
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

  /** Поля, которые у показания — тот же момент числом. */
  const momentFields = new Set([
    'startTime',
    'epochMilliseconds',
    'epochNanoseconds',
    'epochMicroseconds',
    'epochSeconds',
  ]);
  /** Методы моментов Temporal, сравнивающие два момента. */
  const temporalComparisons = new Set(['since', 'until', 'equals']);
  const entryCalls = new Set([
    'performance.getEntries',
    'performance.getEntriesByName',
    'performance.getEntriesByType',
  ]);
  /** Имена, которым присвоены записи `performance.getEntries*()` или их список. */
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
      // `mark.startTime`, `instant.epochMilliseconds` — тот же момент числом.
      return isReading(current.expression);
    }
    if (ts.isCallExpression(current)) {
      const callee = current.expression;
      if (ts.isPropertyAccessExpression(callee) && ['getTime', 'valueOf'].includes(callee.name.text)) {
        return isReading(callee.expression);
      }
      if (ts.isIdentifier(callee) && ['Number', 'BigInt'].includes(callee.text)) {
        // Элемент берётся деструктуризацией с явной проверкой: проверка длины
        // тип индексного доступа не сужает, а обращение `arguments[0]` в
        // strict-режиме остаётся «возможно undefined».
        const [argument] = current.arguments;
        return current.arguments.length === 1 && argument !== undefined && isReading(argument);
      }
      return ts.isIdentifier(callee) && readingFunctions.has(callee.text);
    }
    if (ts.isNewExpression(current) && calleeName(current.expression) === 'Date') {
      // `new Date` без скобок аргументов не имеет вовсе, отсюда `?? []`.
      const [argument] = current.arguments ?? [];
      if (current.arguments?.length === 1 && argument !== undefined) {
        return isReading(argument);
      }
    }
    if (ts.isBinaryExpression(current)) {
      const kind = current.operatorToken.kind;
      if (kind === ts.SyntaxKind.PlusToken) {
        const [left, right] = [isReading(current.left), isReading(current.right)];
        // Начало отсчёта плюс показание `performance.now()` — абсолютный момент.
        const origin = [current.left, current.right].some(
          (side) => calleeName(unwrap(side)) === 'performance.timeOrigin',
        );
        return left !== right || (left && right && origin);
      }
      if (kind === ts.SyntaxKind.MinusToken) {
        // Показание минус показание — длительность, а не момент.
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

  /** Запись или список записей `performance.getEntries*()` (с выборкой элемента). */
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

  // Показания транзитивны: `const copy = started` — тоже показание.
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

  // Аргумент `expect(…)` у цепочки `.not` / `.resolves` / `.rejects` перед матчером.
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
      // Длительность записи, измеренной раньше: сам замер (`performance.measure`)
      // мог быть и в другом файле, а сравнивается его результат здесь.
      return true;
    }
    if (!ts.isCallExpression(node)) {
      return false;
    }
    const callee = calleeName(node.expression);
    if (callee === 'process.hrtime') {
      // `process.hrtime(начало)` возвращает разность — это замер сам по себе.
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
      // `elapsedSince(started)`: функция читает часы и получает показание
      // аргументом — та же разность, спрятанная за помощником.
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
