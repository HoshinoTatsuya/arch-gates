import ts from 'typescript';

import { findWallClockIntervals } from './find-wall-clock-intervals';

const intervalsIn = (code: string): string[] =>
  findWallClockIntervals(ts.createSourceFile('fixture.spec.ts', code, ts.ScriptTarget.Latest, true)).map(
    (interval) => interval.text,
  );

describe('поиск замеров длительности реальными часами', () => {
  it.each([
    [
      'разность с сохранённым показанием',
      'const started = Date.now();\nconst elapsed = Date.now() - started;',
      'Date.now() - started',
    ],
    [
      'разность двух сохранённых показаний',
      'const t1 = performance.now();\nwork();\nconst t2 = performance.now();\nreport(t2 - t1);',
      't2 - t1',
    ],
    [
      'матчер порядка, у которого обе стороны от часов',
      'const started = Date.now();\nexpect(Date.now()).toBeLessThan(started + 5_000);',
      'expect(Date.now()).toBeLessThan(started + 5_000)',
    ],
    [
      'матчер порядка через .not',
      'const started = new Date();\nexpect(new Date()).not.toBeGreaterThan(started);',
      'expect(new Date()).not.toBeGreaterThan(started)',
    ],
    [
      'опрос до дедлайна',
      'const deadline = Date.now() + 1_000;\nwhile (Date.now() < deadline) { poll(); }',
      'Date.now() < deadline',
    ],
    [
      'process.hrtime с началом отсчёта',
      'const start = process.hrtime();\nconst [seconds] = process.hrtime(start);',
      'process.hrtime(start)',
    ],
    [
      'функция-обёртка над часами',
      'const now = () => new Date().getTime();\nconst started = now();\nconst took = now() - started;',
      'now() - started',
    ],
    [
      // Ветка Number(...)/BigInt(...) разбора не была покрыта ни одним
      // случаем: переписывая её под strict-режим, доказать сохранность
      // поведения было нечем. Показание, обёрнутое в Number, обязано
      // остаться показанием.
      'показание, обёрнутое в Number',
      'const started = Number(Date.now());\nconst elapsed = Number(Date.now()) - started;',
      'Number(Date.now()) - started',
    ],
    [
      'показание, обёрнутое в BigInt',
      'const started = BigInt(Date.now());\nconst elapsed = BigInt(Date.now()) - started;',
      'BigInt(Date.now()) - started',
    ],
    [
      // Ветка new Date(показание) тоже не была покрыта положительным случаем:
      // имевшиеся `new Date(Date.now() - …)` стоят среди «это не замер» и от
      // неё не зависят. Мутация «new Date(x) никогда не показание» оставляла
      // спеку зелёной — значит проверки этой ветки не было.
      'показание, обёрнутое в new Date',
      'const started = new Date(Date.now()).getTime();\nconst elapsed = new Date(Date.now()).getTime() - started;',
      'new Date(Date.now()).getTime() - started',
    ],
    [
      'помощник, получающий показание аргументом',
      'const elapsedSince = (t: number) => Date.now() - t;\nconst started = Date.now();\nexpect(elapsedSince(started)).toBeLessThan(5_000);',
      'elapsedSince(started)',
    ],
    [
      'через globalThis и опциональную цепочку',
      'const t0 = performance.now();\nconst took = globalThis.performance?.now() - t0;',
      'globalThis.performance?.now() - t0',
    ],
    [
      'транзитивно через переприсваивание',
      'let mark = 0;\nmark = Date.now();\nconst copy = mark;\nconst took = Date.now() - copy;',
      'Date.now() - copy',
    ],
    [
      'через деструктуризацию',
      'const [first] = [Date.now()];\nconst took = Date.now() - first;',
      'Date.now() - first',
    ],
    // 0.5.0: равенство, матчеры равенства и близости, performance.mark/measure,
    // timeOrigin, Temporal, console.time.
    [
      'строгое равенство показаний',
      'const started = Date.now();\nif (Date.now() === started) { retry(); }',
      'Date.now() === started',
    ],
    [
      'строгое неравенство показаний',
      'const a = Date.now();\nwhile (Date.now() !== a) { spin(); }',
      'Date.now() !== a',
    ],
    [
      'нестрогое равенство показаний',
      'const a = performance.now();\nconst same = performance.now() == a;',
      'performance.now() == a',
    ],
    [
      'нестрогое неравенство показаний',
      'const a = performance.now();\nconst moved = performance.now() != a;',
      'performance.now() != a',
    ],
    [
      'матчер toBe',
      'const started = Date.now();\nexpect(Date.now()).toBe(started);',
      'expect(Date.now()).toBe(started)',
    ],
    [
      'матчер toEqual',
      'const t = new Date();\nexpect(new Date()).toEqual(t);',
      'expect(new Date()).toEqual(t)',
    ],
    [
      'матчер toStrictEqual',
      'const t = Date.now();\nexpect(Date.now()).not.toStrictEqual(t);',
      'expect(Date.now()).not.toStrictEqual(t)',
    ],
    [
      'матчер toBeCloseTo',
      'const t = performance.now();\nexpect(performance.now()).toBeCloseTo(t, -2);',
      'expect(performance.now()).toBeCloseTo(t, -2)',
    ],
    [
      'performance.measure — замер сам по себе',
      "performance.mark('a');\nwork();\nperformance.mark('b');\nconst m = performance.measure('ab', 'a', 'b');",
      "performance.measure('ab', 'a', 'b')",
    ],
    [
      'разность startTime двух меток',
      "const a = performance.mark('a');\nconst b = performance.mark('b');\nreport(b.startTime - a.startTime);",
      'b.startTime - a.startTime',
    ],
    [
      '.duration записи из getEntriesByName',
      "const [entry] = performance.getEntriesByName('ab');\nexpect(entry.duration).toBeLessThan(100);",
      'entry.duration',
    ],
    [
      '.duration элемента getEntriesByType',
      "expect(performance.getEntriesByType('measure')[0].duration).toBeLessThan(5);",
      "performance.getEntriesByType('measure')[0].duration",
    ],
    [
      '.duration записи в цикле по getEntries',
      'for (const e of performance.getEntries()) { log(e.duration); }',
      'e.duration',
    ],
    [
      'разность с performance.timeOrigin',
      'const uptime = Date.now() - performance.timeOrigin;',
      'Date.now() - performance.timeOrigin',
    ],
    [
      'timeOrigin + performance.now() — абсолютный момент',
      'const started = performance.timeOrigin + performance.now();\nconst took = Date.now() - started;',
      'Date.now() - started',
    ],
    [
      'Temporal.Now и since',
      'const t0 = Temporal.Now.instant();\nconst took = Temporal.Now.instant().since(t0);',
      'Temporal.Now.instant().since(t0)',
    ],
    [
      'Temporal.Instant.compare двух моментов',
      'const a = Temporal.Now.instant();\nconst b = Temporal.Now.instant();\nexpect(Temporal.Instant.compare(a, b)).toBe(-1);',
      'Temporal.Instant.compare(a, b)',
    ],
    [
      'разность epochMilliseconds',
      'const a = Temporal.Now.zonedDateTimeISO();\nconst took = Temporal.Now.instant().epochMilliseconds - a.epochMilliseconds;',
      'Temporal.Now.instant().epochMilliseconds - a.epochMilliseconds',
    ],
    [
      'console.timeEnd — замер, одна находка на пару',
      "console.time('step');\nwork();\nconsole.timeEnd('step');",
      "console.timeEnd('step')",
    ],
    [
      'console.timeLog — промежуточный замер',
      "console.time('step');\nconsole.timeLog('step');",
      "console.timeLog('step')",
    ],
    [
      // Затенение не разбирается намеренно: ошибка в сторону лишней находки.
      'затенённое имя — лишняя находка, а не пропуск',
      'const t = Date.now();\nfunction f(t: number) { return Date.now() - t; }',
      'Date.now() - t',
    ],
  ])('находит: %s', (_case, code, expected) => {
    expect(intervalsIn(code)).toEqual([expected]);
  });

  it.each([
    ['фикстура «сутки назад» литералом', 'const вчера = new Date(Date.now() - 24 * 60 * 60 * 1000);'],
    ['фикстура «сутки назад» постоянной', 'const вчера = Date.now() - DAY_MS;'],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: текст фикстуры содержит шаблон
    ['уникальный префикс ключей', 'const prefix = `spec-${process.pid}-${Date.now()}`;'],
    [
      'поддельные часы jest',
      'const started = jest.now();\nawait jest.advanceTimersByTimeAsync(1_000);\nexpect(jest.now() - started).toBe(1_000);',
    ],
    ['сравнение с одним показанием', 'expect(job.createdAt.getTime()).toBeLessThanOrEqual(Date.now());'],
    [
      'даты с аргументами — не часы',
      'const span = new Date(2026, 0, 2).getTime() - new Date(2026, 0, 1).getTime();',
    ],
    [
      'одноимённое свойство — не переменная от часов',
      'const started = Date.now();\nconst took = report.started - report.finished;',
    ],
    [
      // Форма, которую давала первая версия поиска сотнями: построитель
      // фикстуры читает часы, а в аргумент уходит объект с моментом внутри.
      'построитель фикстуры, читающий часы, с моментом внутри объекта',
      'const card = (o = {}) => ({ createdAt: new Date(), ...o });\nconst вчера = new Date(Date.now() - DAY_MS);\nbuild(card({ createdAt: вчера }));',
    ],
    ['равенство с одним показанием', 'if (Date.now() === 0) { never(); }'],
    ['toBe с одним показанием', 'expect(Date.now()).toBe(FIXED);'],
    ['toEqual с датой-литералом', 'expect(job.createdAt).toEqual(new Date(0));'],
    ['метка без замера', "performance.mark('a');\nconsole.time('x');"],
    ['.duration не записи performance', 'expect(config.duration).toBe(5);'],
    [
      'Temporal не из часов',
      "const took = Temporal.Instant.compare(Temporal.Instant.from(a), Temporal.Instant.from('2026-01-01T00:00:00Z'));",
    ],
    ['equals не моментов', 'const same = left.equals(right);'],
    // Имя пояса системы — не показание часов (внешний аудит 14.11.2026).
    [
      'Temporal.Now.timeZoneId',
      'const zone = Temporal.Now.timeZoneId();\nexpect(Temporal.Now.timeZoneId()).toBe(zone);',
    ],
  ])('не находит: %s', (_case, code) => {
    expect(intervalsIn(code)).toEqual([]);
  });
});

describe('Temporal.Now: показание часов — всё, кроме имени пояса', () => {
  it('время суток из Temporal.Now — показание, имя пояса той же формы — нет', () => {
    expect(
      intervalsIn('const a = Temporal.Now.plainTimeISO();\nexpect(Temporal.Now.plainTimeISO()).toBe(a);'),
    ).toEqual(['expect(Temporal.Now.plainTimeISO()).toBe(a)']);
    expect(
      intervalsIn('const a = Temporal.Now.timeZoneId();\nexpect(Temporal.Now.timeZoneId()).toBe(a);'),
    ).toEqual([]);
  });
});

/**
 * Аудит 15.11.2026: часы под псевдонимом замером не считались — спека мерила
 * длительность мимо гейта. Рядом — тот же псевдоним без замера (момент, а не
 * разность) и чужая функция с тем же именем члена.
 */
describe('поиск замеров: часы под псевдонимом', () => {
  it.each([
    [
      "import { performance as perf } from 'node:perf_hooks';\nconst a = perf.now();\nreport(perf.now() - a);",
      ['perf.now() - a'],
    ],
    [
      "import * as ph from 'perf_hooks';\nconst a = ph.performance.now();\nreport(ph.performance.now() - a);",
      ['ph.performance.now() - a'],
    ],
    [
      "import { hrtime } from 'node:process';\nconst a = hrtime.bigint();\nreport(hrtime.bigint() - a);",
      ['hrtime.bigint() - a'],
    ],
    [
      "const { performance: p } = require('perf_hooks');\nconst a = p.now();\nreport(p.now() - a);",
      ['p.now() - a'],
    ],
    ['const clock = Date;\nconst a = clock.now();\nreport(clock.now() - a);', ['clock.now() - a']],
    ['const { now } = Date;\nconst a = now();\nreport(now() - a);', ['now() - a']],
    ["import { performance as perf } from 'node:perf_hooks';\nconst deadline = perf.now() + 1_000;", []],
    ['const timer = { now: () => 1 };\nconst a = timer.now();\nreport(timer.now() - a);', []],
  ])('%j', (code, expected) => {
    expect(intervalsIn(code)).toEqual(expected);
  });
});
