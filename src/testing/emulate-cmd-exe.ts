import type { CmdChar } from './cmd-char.type';

/**
 * A model of cmd.exe and of argv parsing by a program — to check the launch line of a
 * `.cmd` without Windows. Deliberately stricter than the real cmd.exe:
 *  - phase 1 (`%` expansion): any `%name%` with a name without `^` is considered a
 *    DEFINED variable — the refusal "would expand"; a name with `^` in a command
 *    line is undefined and stays as is (this is what cmd.exe does);
 *  - phase 2: outside quotes `^x` → `x`, unescaped `&`, `|`, `<`, `>` are a
 *    refusal "would cut the command"; inside quotes everything is literal;
 *  - `/s /c "…"`: the first and the last quotes are removed;
 *  - a `.cmd`/`.bat` program passes the tail on through `%*`: the tail goes through phase 2
 *    once more (the substituted text does not go through phase 1 again);
 *  - the final line is split into argv by the MSVCRT rules (CommandLineToArgvW).
 */
export const emulateCmdExe = (
  cmdArgs: readonly string[],
): { readonly program: string; readonly argv: readonly string[] } => {
  const isBlank = (ch: string | undefined): boolean => ch === ' ' || ch === '\t';

  /** Phase 1: `%name%` without `^` in the name is a variable that cmd.exe would substitute. */
  const expandPercent = (line: string): void => {
    let from = line.indexOf('%');
    while (from !== -1) {
      const to = line.indexOf('%', from + 1);
      if (to === -1) {
        return;
      }
      const name = line.slice(from + 1, to);
      if (name.length > 0 && !name.includes('^')) {
        throw new Error(`cmd.exe would expand %${name}%: ${line}`);
      }
      from = to;
    }
  };

  /** Phase 2: removal of `^` outside quotes; an unescaped command separator is a refusal. */
  const caretPass = (text: string): CmdChar[] => {
    const out: CmdChar[] = [];
    let inQuotes = false;
    for (let index = 0; index < text.length; index += 1) {
      const ch = text[index] as string;
      if (ch === '\r' || ch === '\n') {
        throw new Error('a line break ends a cmd.exe command');
      }
      if (ch === '"') {
        inQuotes = !inQuotes;
        out.push({ ch, literal: false });
      } else if (inQuotes) {
        out.push({ ch, literal: true });
      } else if (ch === '^') {
        index += 1;
        if (index >= text.length) {
          throw new Error(`a dangling ^ at the end: ${text}`);
        }
        out.push({ ch: text[index] as string, literal: true });
      } else if ('&|<>'.includes(ch)) {
        throw new Error(`cmd.exe would cut the command at "${ch}": ${text}`);
      } else {
        out.push({ ch, literal: false });
      }
    }
    return out;
  };

  /** Parsing of a command line into argv by an MSVCRT program (CommandLineToArgvW). */
  const splitArgv = (line: string): string[] => {
    const argv: string[] = [];
    let current = '';
    let started = false;
    let inQuotes = false;
    for (let index = 0; index < line.length; index += 1) {
      const ch = line[index] as string;
      if (ch === '\\') {
        let slashes = 0;
        while (line[index] === '\\') {
          slashes += 1;
          index += 1;
        }
        if (line[index] === '"') {
          current += '\\'.repeat(Math.floor(slashes / 2));
          if (slashes % 2 === 1) {
            current += '"';
          } else {
            index -= 1;
          }
        } else {
          current += '\\'.repeat(slashes);
          index -= 1;
        }
        started = true;
      } else if (ch === '"') {
        if (inQuotes && line[index + 1] === '"') {
          current += '"';
          index += 1;
        } else {
          inQuotes = !inQuotes;
        }
        started = true;
      } else if (isBlank(ch) && !inQuotes) {
        if (started) {
          argv.push(current);
        }
        current = '';
        started = false;
      } else {
        current += ch;
        started = true;
      }
    }
    if (started) {
      argv.push(current);
    }
    return argv;
  };

  const [d, s, c, quoted, ...extra] = cmdArgs;
  if (d !== '/d' || s !== '/s' || c !== '/c' || quoted === undefined || extra.length > 0) {
    throw new Error(`cmd.exe expects /d /s /c "<line>", got ${JSON.stringify(cmdArgs)}`);
  }
  if (quoted.length < 2 || !quoted.startsWith('"') || !quoted.endsWith('"')) {
    throw new Error(`the line after /s /c is not in quotes: ${quoted}`);
  }
  const line = quoted.slice(1, -1);
  expandPercent(line);
  const parsed = caretPass(line);
  let index = 0;
  let program = '';
  while (index < parsed.length && !(isBlank(parsed[index]?.ch) && parsed[index]?.literal === false)) {
    const char = parsed[index] as CmdChar;
    if (!(char.ch === '"' && !char.literal)) {
      program += char.ch;
    }
    index += 1;
  }
  while (index < parsed.length && isBlank(parsed[index]?.ch) && parsed[index]?.literal === false) {
    index += 1;
  }
  const tail = parsed
    .slice(index)
    .map((char) => char.ch)
    .join('');
  const forwarded = /\.(?:cmd|bat)$/i.test(program)
    ? caretPass(tail)
        .map((char) => char.ch)
        .join('')
    : tail;
  return { program, argv: splitArgv(forwarded) };
};
