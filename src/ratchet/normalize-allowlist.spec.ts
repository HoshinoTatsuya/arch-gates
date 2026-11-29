import { compareAllowlist } from './compare-allowlist';
import { LEGACY_REASON, normalizeAllowlist } from './normalize-allowlist';

/**
 * External audit 14.11.2026: a `null` entry (and another one of the wrong shape) crashed the comparison
 * with a TypeError. Now it is unexplained and allows no findings; correct
 * entries of both shapes work as before.
 */
describe('normalizeAllowlist: an entry of the wrong shape is unexplained, not a crash of the comparison', () => {
  const raw = {
    'src/legacy.ts': 2,
    'src/ok.ts': { count: 1, reason: 'factory: three entities of one contract' },
  };

  it('correct entries of both shapes are kept; a numeric one gets a placeholder only from the frozen baseline', () => {
    expect(normalizeAllowlist(raw, { 'src/legacy.ts': 2 })).toEqual({
      'src/legacy.ts': { count: 2, reason: LEGACY_REASON },
      'src/ok.ts': { count: 1, reason: 'factory: three entities of one contract' },
    });
  });

  /**
   * Audit 15.11.2026: a new numeric entry `"x.ts": 3` got a placeholder and
   * passed "a reason is named". Now only a baseline entry, not above its number.
   */
  it('a numeric entry outside the baseline or above its number is unexplained', () => {
    const allowlist = normalizeAllowlist({ 'src/legacy.ts': 2, 'src/new.ts': 3 }, { 'src/legacy.ts': 1 });
    expect(allowlist).toEqual({
      'src/legacy.ts': { count: 2, reason: '' },
      'src/new.ts': { count: 3, reason: '' },
    });
    expect(compareAllowlist(new Map(), allowlist, (file) => [file]).unexplained).toEqual([
      'src/legacy.ts',
      'src/new.ts',
    ]);
  });

  it('a reason shorter than the threshold is unexplained; the threshold is configurable, the baseline placeholder is not a short reason', () => {
    const allowlist = normalizeAllowlist(
      { 'src/a.ts': { count: 1, reason: 'adapter' }, 'src/b.ts': 1 },
      { 'src/b.ts': 1 },
    );
    expect(compareAllowlist(new Map(), allowlist, (file) => [file]).unexplained).toEqual(['src/a.ts']);
    expect(compareAllowlist(new Map(), allowlist, (file) => [file], 7).unexplained).toEqual([]);
    expect(compareAllowlist(new Map(), allowlist, (file) => [file], 8).unexplained).toEqual(['src/a.ts']);
  });

  it('null, a string and a non-numeric count are unexplained, with zero allowed', () => {
    const malformed = JSON.parse(
      '{"src/a.ts": null, "src/b.ts": "x", "src/c.ts": {"count": "2", "reason": "r"}}',
    );
    const allowlist = normalizeAllowlist({ ...raw, ...malformed }, { 'src/legacy.ts': 2 });
    const result = compareAllowlist(
      new Map([
        ['src/a.ts', [1]],
        ['src/ok.ts', [1]],
      ]),
      allowlist,
      (file) => [file],
    );

    expect(allowlist['src/a.ts']).toEqual({ count: 0, reason: '' });
    expect(allowlist['src/c.ts']).toEqual({ count: 0, reason: 'r' });
    expect(result.violations).toEqual(['src/a.ts']);
    // `src/c.ts`: the reason "r" is shorter than the threshold.
    expect(result.unexplained).toEqual(['src/a.ts', 'src/b.ts', 'src/c.ts']);
  });

  it('an allowlist that is not an object is a refusal with the shape, not "no entries"', () => {
    expect(() => normalizeAllowlist(JSON.parse('null'))).toThrow(/allowlist is not an object/);
    expect(() => normalizeAllowlist(JSON.parse('[1]'))).toThrow(/allowlist is not an object/);
  });
});
