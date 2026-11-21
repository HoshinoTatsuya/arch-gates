import { compareAllowlist } from './compare-allowlist';
import { LEGACY_REASON, normalizeAllowlist } from './normalize-allowlist';

/**
 * Внешний аудит 14.11.2026: запись `null` (и иная не той формы) роняла сверку
 * TypeError'ом. Теперь она необъяснённая и не допускает находок; верные
 * записи обеих форм — как прежде.
 */
describe('normalizeAllowlist: запись не той формы — необъяснённая, а не падение сверки', () => {
  const raw = {
    'src/legacy.ts': 2,
    'src/ok.ts': { count: 1, reason: 'фабрика: три сущности одного контракта' },
  };

  it('верные записи обеих форм сохраняются; числовая — с заглушкой только из замороженной базы', () => {
    expect(normalizeAllowlist(raw, { 'src/legacy.ts': 2 })).toEqual({
      'src/legacy.ts': { count: 2, reason: LEGACY_REASON },
      'src/ok.ts': { count: 1, reason: 'фабрика: три сущности одного контракта' },
    });
  });

  /**
   * Аудит 15.11.2026: новая числовая запись `"x.ts": 3` получала заглушку и
   * проходила «причина названа». Теперь — только запись базы, не выше её числа.
   */
  it('числовая запись вне базы или выше её числа — необъяснённая', () => {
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

  it('причина короче порога — необъяснённая; порог задаётся, заглушка базы — не короткая причина', () => {
    const allowlist = normalizeAllowlist(
      { 'src/a.ts': { count: 1, reason: 'адаптер' }, 'src/b.ts': 1 },
      { 'src/b.ts': 1 },
    );
    expect(compareAllowlist(new Map(), allowlist, (file) => [file]).unexplained).toEqual(['src/a.ts']);
    expect(compareAllowlist(new Map(), allowlist, (file) => [file], 7).unexplained).toEqual([]);
    expect(compareAllowlist(new Map(), allowlist, (file) => [file], 8).unexplained).toEqual(['src/a.ts']);
  });

  it('null, строка и нечисловой count — необъяснённые, с нулём допущенного', () => {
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
    // `src/c.ts` — причина «r» короче порога.
    expect(result.unexplained).toEqual(['src/a.ts', 'src/b.ts', 'src/c.ts']);
  });

  it('allowlist не объект — отказ с формой, а не «записей нет»', () => {
    expect(() => normalizeAllowlist(JSON.parse('null'))).toThrow(/allowlist не объект/);
    expect(() => normalizeAllowlist(JSON.parse('[1]'))).toThrow(/allowlist не объект/);
  });
});
