import { failureText } from './failure-text';

const throwing = (what: string) => () => {
  throw new Error(what);
};

describe('failureText: текст брошенного значения, который сам не бросает', () => {
  it.each([
    ['без прототипа', Object.create(null), '[object Object]'],
    ['без прототипа с message', Object.assign(Object.create(null), { message: 'причина' }), 'причина'],
    ['с бросающим toString', { toString: throwing('toString') }, '[object Object]'],
    ['с бросающим Symbol.toPrimitive', { [Symbol.toPrimitive]: throwing('toPrimitive') }, '[object Object]'],
    [
      'Error с бросающим геттером message',
      Object.defineProperty(new Error('x'), 'message', { get: throwing('getter') }),
      '[object Error]',
    ],
    ['обычная Error — её message, как прежде', new TypeError('сломано'), 'сломано'],
    [
      'Error с нестроковым message — «Имя: сообщение»',
      Object.assign(new Error(), { message: 42 }),
      'Error: 42',
    ],
    ['строка', 'текст', 'текст'],
    ['число', 7, '7'],
    ['undefined', undefined, 'undefined'],
    ['null', null, 'null'],
  ])('%s', (_label, value, expected) => {
    expect(failureText(value)).toBe(expected);
  });

  it('Proxy, у которого бросает всё, — заглушка, а не исключение', () => {
    const hostile = new Proxy(
      {},
      {
        get: throwing('get'),
        getPrototypeOf: throwing('getPrototypeOf'),
      },
    );
    expect(failureText(hostile)).toBe('[значение без текста]');
  });
});
