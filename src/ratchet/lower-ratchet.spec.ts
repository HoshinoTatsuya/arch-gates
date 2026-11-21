import { lowerRatchet } from './lower-ratchet';

describe('lowerRatchet: планка храповика — только вниз', () => {
  it('факт меньше — планка опускается до факта', () => {
    expect(lowerRatchet({ a: 5 }, { a: 3 })).toEqual({ a: 3 });
  });

  it('факт больше — планка остаётся прежней, а не поднимается', () => {
    expect(lowerRatchet({ a: 5 }, { a: 9 })).toEqual({ a: 5 });
  });

  it('нового нарушителя команда не вносит; исчезнувший — ноль', () => {
    expect(lowerRatchet({ a: 5, gone: 2 }, { a: 5, fresh: 4 })).toEqual({
      a: 5,
      gone: 0,
    });
  });
});
