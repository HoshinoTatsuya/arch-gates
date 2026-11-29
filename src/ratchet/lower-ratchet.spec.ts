import { lowerRatchet } from './lower-ratchet';

describe('lowerRatchet: the ratchet bar only goes down', () => {
  it('a smaller actual value lowers the bar to the actual value', () => {
    expect(lowerRatchet({ a: 5 }, { a: 3 })).toEqual({ a: 3 });
  });

  it('a larger actual value keeps the bar as it was instead of raising it', () => {
    expect(lowerRatchet({ a: 5 }, { a: 9 })).toEqual({ a: 5 });
  });

  it('the command does not add a new offender; one that disappeared becomes zero', () => {
    expect(lowerRatchet({ a: 5, gone: 2 }, { a: 5, fresh: 4 })).toEqual({
      a: 5,
      gone: 0,
    });
  });
});
