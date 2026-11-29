import { failureText } from './failure-text';

const throwing = (what: string) => () => {
  throw new Error(what);
};

describe('failureText: the text of a thrown value, which does not throw itself', () => {
  it.each([
    ['without a prototype', Object.create(null), '[object Object]'],
    ['without a prototype, with message', Object.assign(Object.create(null), { message: 'cause' }), 'cause'],
    ['with a throwing toString', { toString: throwing('toString') }, '[object Object]'],
    [
      'with a throwing Symbol.toPrimitive',
      { [Symbol.toPrimitive]: throwing('toPrimitive') },
      '[object Object]',
    ],
    [
      'Error with a throwing message getter',
      Object.defineProperty(new Error('x'), 'message', { get: throwing('getter') }),
      '[object Error]',
    ],
    ['a plain Error gives its message, as before', new TypeError('broken'), 'broken'],
    [
      'Error with a non-string message gives "Name: message"',
      Object.assign(new Error(), { message: 42 }),
      'Error: 42',
    ],
    ['string', 'text', 'text'],
    ['number', 7, '7'],
    ['undefined', undefined, 'undefined'],
    ['null', null, 'null'],
  ])('%s', (_label, value, expected) => {
    expect(failureText(value)).toBe(expected);
  });

  it('a Proxy where everything throws gives a placeholder, not an exception', () => {
    const hostile = new Proxy(
      {},
      {
        get: throwing('get'),
        getPrototypeOf: throwing('getPrototypeOf'),
      },
    );
    expect(failureText(hostile)).toBe('[value without text]');
  });
});
