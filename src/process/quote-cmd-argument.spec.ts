import { quoteCmdArgument } from './quote-cmd-argument';

/**
 * The expected strings are derived by hand from the rules of cmd.exe (phase 2 removes `^` outside
 * quotes) and MSVCRT (backslashes before a quote are doubled): a `.cmd` wrapper
 * parses the line twice, so each `^`/metacharacter is escaped twice.
 * That the strings really arrive at the program literally is checked by the cmd.exe model
 * in the `buildCmdInvocation` spec.
 */
describe('quoteCmdArgument: an argument for cmd.exe /d /s /c and a .cmd wrapper', () => {
  it.each([
    ['plain', '^^^"plain^^^"'],
    ['a b', '^^^"a^^^ b^^^"'],
    // %VAR% would be expanded even in quotes: `^` breaks the variable name.
    ['%PATH%', '^^^"^^^%PATH^^^%^^^"'],
    ['!x!', '^^^"^^^!x^^^!^^^"'],
    ['a&b|c', '^^^"a^^^&b^^^|c^^^"'],
    ['x^y', '^^^"x^^^^y^^^"'],
    // A quote inside: the backslashes before it are doubled, the quote itself becomes \".
    ['say "hi"', '^^^"say^^^ \\^^^"hi\\^^^"^^^"'],
    // Trailing backslashes are doubled: otherwise they would escape the closing quote.
    ['dir\\', '^^^"dir\\\\^^^"'],
    ['', '^^^"^^^"'],
  ])('%j → %s', (arg, quoted) => {
    expect(quoteCmdArgument(arg)).toBe(quoted);
  });

  it('a line break and NUL cannot be expressed in a cmd.exe command line — a refusal', () => {
    expect(() => quoteCmdArgument('a\nb')).toThrow(/line break/);
    expect(() => quoteCmdArgument('a\rb')).toThrow(/line break/);
    expect(() => quoteCmdArgument('a\0b')).toThrow(/line break/);
  });
});
