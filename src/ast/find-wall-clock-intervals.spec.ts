import ts from 'typescript';

import { findWallClockIntervals } from './find-wall-clock-intervals';

const intervalsIn = (code: string): string[] =>
  findWallClockIntervals(ts.createSourceFile('fixture.spec.ts', code, ts.ScriptTarget.Latest, true)).map(
    (interval) => interval.text,
  );

describe('finding duration measurements with the real clock', () => {
  it.each([
    [
      'difference with a stored reading',
      'const started = Date.now();\nconst elapsed = Date.now() - started;',
      'Date.now() - started',
    ],
    [
      'difference of two stored readings',
      'const t1 = performance.now();\nwork();\nconst t2 = performance.now();\nreport(t2 - t1);',
      't2 - t1',
    ],
    [
      'ordering matcher with the clock on both sides',
      'const started = Date.now();\nexpect(Date.now()).toBeLessThan(started + 5_000);',
      'expect(Date.now()).toBeLessThan(started + 5_000)',
    ],
    [
      'ordering matcher through .not',
      'const started = new Date();\nexpect(new Date()).not.toBeGreaterThan(started);',
      'expect(new Date()).not.toBeGreaterThan(started)',
    ],
    [
      'polling until a deadline',
      'const deadline = Date.now() + 1_000;\nwhile (Date.now() < deadline) { poll(); }',
      'Date.now() < deadline',
    ],
    [
      'process.hrtime with a start point',
      'const start = process.hrtime();\nconst [seconds] = process.hrtime(start);',
      'process.hrtime(start)',
    ],
    [
      'a wrapper function over the clock',
      'const now = () => new Date().getTime();\nconst started = now();\nconst took = now() - started;',
      'now() - started',
    ],
    [
      // The Number(...)/BigInt(...) parsing branch was not covered by a single
      // case: when rewriting it for strict mode, there was nothing to prove the behaviour
      // was preserved. A reading wrapped in Number must
      // stay a reading.
      'a reading wrapped in Number',
      'const started = Number(Date.now());\nconst elapsed = Number(Date.now()) - started;',
      'Number(Date.now()) - started',
    ],
    [
      'a reading wrapped in BigInt',
      'const started = BigInt(Date.now());\nconst elapsed = BigInt(Date.now()) - started;',
      'BigInt(Date.now()) - started',
    ],
    [
      // The new Date(reading) branch was not covered by a positive case either:
      // the existing `new Date(Date.now() - …)` are among the "not a measurement" cases and do not
      // depend on it. The mutation "new Date(x) is never a reading" left
      // the spec green, so this branch was not checked.
      'a reading wrapped in new Date',
      'const started = new Date(Date.now()).getTime();\nconst elapsed = new Date(Date.now()).getTime() - started;',
      'new Date(Date.now()).getTime() - started',
    ],
    [
      'a helper that receives a reading as an argument',
      'const elapsedSince = (t: number) => Date.now() - t;\nconst started = Date.now();\nexpect(elapsedSince(started)).toBeLessThan(5_000);',
      'elapsedSince(started)',
    ],
    [
      'through globalThis and optional chaining',
      'const t0 = performance.now();\nconst took = globalThis.performance?.now() - t0;',
      'globalThis.performance?.now() - t0',
    ],
    [
      'transitively through reassignment',
      'let mark = 0;\nmark = Date.now();\nconst copy = mark;\nconst took = Date.now() - copy;',
      'Date.now() - copy',
    ],
    [
      'through destructuring',
      'const [first] = [Date.now()];\nconst took = Date.now() - first;',
      'Date.now() - first',
    ],
    // 0.5.0: equality, equality and closeness matchers, performance.mark/measure,
    // timeOrigin, Temporal, console.time.
    [
      'strict equality of readings',
      'const started = Date.now();\nif (Date.now() === started) { retry(); }',
      'Date.now() === started',
    ],
    [
      'strict inequality of readings',
      'const a = Date.now();\nwhile (Date.now() !== a) { spin(); }',
      'Date.now() !== a',
    ],
    [
      'loose equality of readings',
      'const a = performance.now();\nconst same = performance.now() == a;',
      'performance.now() == a',
    ],
    [
      'loose inequality of readings',
      'const a = performance.now();\nconst moved = performance.now() != a;',
      'performance.now() != a',
    ],
    [
      'toBe matcher',
      'const started = Date.now();\nexpect(Date.now()).toBe(started);',
      'expect(Date.now()).toBe(started)',
    ],
    [
      'toEqual matcher',
      'const t = new Date();\nexpect(new Date()).toEqual(t);',
      'expect(new Date()).toEqual(t)',
    ],
    [
      'toStrictEqual matcher',
      'const t = Date.now();\nexpect(Date.now()).not.toStrictEqual(t);',
      'expect(Date.now()).not.toStrictEqual(t)',
    ],
    [
      'toBeCloseTo matcher',
      'const t = performance.now();\nexpect(performance.now()).toBeCloseTo(t, -2);',
      'expect(performance.now()).toBeCloseTo(t, -2)',
    ],
    [
      'performance.measure is a measurement by itself',
      "performance.mark('a');\nwork();\nperformance.mark('b');\nconst m = performance.measure('ab', 'a', 'b');",
      "performance.measure('ab', 'a', 'b')",
    ],
    [
      'difference of startTime of two marks',
      "const a = performance.mark('a');\nconst b = performance.mark('b');\nreport(b.startTime - a.startTime);",
      'b.startTime - a.startTime',
    ],
    [
      '.duration of an entry from getEntriesByName',
      "const [entry] = performance.getEntriesByName('ab');\nexpect(entry.duration).toBeLessThan(100);",
      'entry.duration',
    ],
    [
      '.duration of an element of getEntriesByType',
      "expect(performance.getEntriesByType('measure')[0].duration).toBeLessThan(5);",
      "performance.getEntriesByType('measure')[0].duration",
    ],
    [
      '.duration of an entry in a loop over getEntries',
      'for (const e of performance.getEntries()) { log(e.duration); }',
      'e.duration',
    ],
    [
      'difference with performance.timeOrigin',
      'const uptime = Date.now() - performance.timeOrigin;',
      'Date.now() - performance.timeOrigin',
    ],
    [
      'timeOrigin + performance.now() is an absolute moment',
      'const started = performance.timeOrigin + performance.now();\nconst took = Date.now() - started;',
      'Date.now() - started',
    ],
    [
      'Temporal.Now and since',
      'const t0 = Temporal.Now.instant();\nconst took = Temporal.Now.instant().since(t0);',
      'Temporal.Now.instant().since(t0)',
    ],
    [
      'Temporal.Instant.compare of two moments',
      'const a = Temporal.Now.instant();\nconst b = Temporal.Now.instant();\nexpect(Temporal.Instant.compare(a, b)).toBe(-1);',
      'Temporal.Instant.compare(a, b)',
    ],
    [
      'difference of epochMilliseconds',
      'const a = Temporal.Now.zonedDateTimeISO();\nconst took = Temporal.Now.instant().epochMilliseconds - a.epochMilliseconds;',
      'Temporal.Now.instant().epochMilliseconds - a.epochMilliseconds',
    ],
    [
      'console.timeEnd is a measurement, one finding per pair',
      "console.time('step');\nwork();\nconsole.timeEnd('step');",
      "console.timeEnd('step')",
    ],
    [
      'console.timeLog is an intermediate measurement',
      "console.time('step');\nconsole.timeLog('step');",
      "console.timeLog('step')",
    ],
    [
      // Shadowing is deliberately not resolved: errors go toward an extra finding.
      'a shadowed name gives an extra finding, not a miss',
      'const t = Date.now();\nfunction f(t: number) { return Date.now() - t; }',
      'Date.now() - t',
    ],
  ])('finds: %s', (_case, code, expected) => {
    expect(intervalsIn(code)).toEqual([expected]);
  });

  it.each([
    ['fixture "a day ago" with a literal', 'const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);'],
    ['fixture "a day ago" with a constant', 'const yesterday = Date.now() - DAY_MS;'],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the fixture text contains a template
    ['unique key prefix', 'const prefix = `spec-${process.pid}-${Date.now()}`;'],
    [
      'jest fake timers',
      'const started = jest.now();\nawait jest.advanceTimersByTimeAsync(1_000);\nexpect(jest.now() - started).toBe(1_000);',
    ],
    ['comparison with one reading', 'expect(job.createdAt.getTime()).toBeLessThanOrEqual(Date.now());'],
    [
      'dates with arguments are not the clock',
      'const span = new Date(2026, 0, 2).getTime() - new Date(2026, 0, 1).getTime();',
    ],
    [
      'a property with the same name is not a clock variable',
      'const started = Date.now();\nconst took = report.started - report.finished;',
    ],
    [
      // The form the first version of the search reported by the hundreds: a fixture
      // builder reads the clock, and an object with a moment inside goes into the argument.
      'a fixture builder that reads the clock, with a moment inside the object',
      'const card = (o = {}) => ({ createdAt: new Date(), ...o });\nconst yesterday = new Date(Date.now() - DAY_MS);\nbuild(card({ createdAt: yesterday }));',
    ],
    ['equality with one reading', 'if (Date.now() === 0) { never(); }'],
    ['toBe with one reading', 'expect(Date.now()).toBe(FIXED);'],
    ['toEqual with a literal date', 'expect(job.createdAt).toEqual(new Date(0));'],
    ['a mark without a measurement', "performance.mark('a');\nconsole.time('x');"],
    ['.duration not of a performance entry', 'expect(config.duration).toBe(5);'],
    [
      'Temporal not from the clock',
      "const took = Temporal.Instant.compare(Temporal.Instant.from(a), Temporal.Instant.from('2026-01-01T00:00:00Z'));",
    ],
    ['equals not of moments', 'const same = left.equals(right);'],
    // The system time zone name is not a clock reading (external audit of 14.11.2026).
    [
      'Temporal.Now.timeZoneId',
      'const zone = Temporal.Now.timeZoneId();\nexpect(Temporal.Now.timeZoneId()).toBe(zone);',
    ],
  ])('does not find: %s', (_case, code) => {
    expect(intervalsIn(code)).toEqual([]);
  });
});

describe('Temporal.Now: a clock reading is everything except the time zone name', () => {
  it('the time of day from Temporal.Now is a reading, the time zone name of the same form is not', () => {
    expect(
      intervalsIn('const a = Temporal.Now.plainTimeISO();\nexpect(Temporal.Now.plainTimeISO()).toBe(a);'),
    ).toEqual(['expect(Temporal.Now.plainTimeISO()).toBe(a)']);
    expect(
      intervalsIn('const a = Temporal.Now.timeZoneId();\nexpect(Temporal.Now.timeZoneId()).toBe(a);'),
    ).toEqual([]);
  });
});

/**
 * Audit of 15.11.2026: the clock under an alias did not count as a measurement: a spec measured
 * durations past the gate. Next to it: the same alias without a measurement (a moment, not
 * a difference) and a foreign function with the same member name.
 */
describe('finding measurements: the clock under an alias', () => {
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
