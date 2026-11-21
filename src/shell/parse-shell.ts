import { SHELL_RESERVED_WORDS } from './shell-reserved-words.constant';
import type { ShellCommand } from './types/shell-command.type';
import type { ShellParse } from './types/shell-parse.type';
import type { ShellRedirect } from './types/shell-redirect.type';
import type { ShellWord } from './types/shell-word.type';
import type { ShellWordPart } from './types/shell-word-part.type';

/**
 * Разбор скрипта оболочки в дерево команд — подмножество POSIX sh и bash,
 * которое встречается в `scripts` package.json, хуках git и шагах CI:
 *  - кавычки `'…'`, `"…"`, `$'…'`, `$"…"`; обратная косая — как у shell
 *    (вне кавычек экранирует любой знак, в двойных — только `"`, `\`, `$`,
 *    `` ` ``, перевод строки); `\` + перевод строки склеивает строки;
 *  - подстановки `$X`, `${…}` (с вложенными), `$(…)`, обратные кавычки,
 *    `$((…))`, `<(…)`/`>(…)` — вложенные скрипты разбираются рекурсивно;
 *  - списки и конвейеры `;`, `&`, `&&`, `||`, `|`, `|&`, перевод строки;
 *  - перенаправления `[n]>`, `>>`, `>|`, `<`, `<>`, `>&`, `<&`, `&>`, `&>>`,
 *    `<<<`, here-документы `<<`/`<<-` с телом (подстановки в теле — только
 *    при разделителе без кавычек);
 *  - составные команды: `( … )`, `{ …; }`, `if/elif/else`, `while`, `until`,
 *    `for`/`select` (и `for ((…))`), `case` (`;;`, `;&`, `;;&`), функции
 *    (`f() …`, `function f …`), `(( … ))`, `[[ … ]]`, `!`; массивы `a=(…)`;
 *  - комментарий — `#` в начале слова.
 *
 * Всё прочее — ОТКАЗ с причиной (`ok: false`): незакрытая кавычка,
 * подстановка или here-документ, лишняя `)`, неожиданное ключевое слово.
 * «Не смог разобрать» нельзя путать с «команды нет»: правило, получившее отказ,
 * обязано судить его как нарушение.
 *
 * Чего разбор НЕ знает: алиасов и смысла аргументов — какая программа
 * исполняет свои аргументы (`sh -c`, `npx`, `env`), решает тот, кто читает
 * дерево.
 */
export function parseShell(script: string): ShellParse {
  class ShellSyntaxFailure extends Error {}

  const scan = (source: string): { list(): ShellCommand[]; heredocBody(): ShellCommand[] } => {
    const length = source.length;
    let pos = 0;
    type PendingHeredoc = {
      delimiter: string;
      stripTabs: boolean;
      quoted: boolean;
      fill(body: string, nested: readonly ShellCommand[]): void;
    };
    const pending: PendingHeredoc[] = [];

    /** Начала строк — один раз: номер строки нужен каждой команде. */
    const lineStarts = [0];
    for (let index = 0; index < length; index += 1) {
      if (source[index] === '\n') {
        lineStarts.push(index + 1);
      }
    }
    const lineAt = (at: number): number => {
      let low = 0;
      let high = lineStarts.length - 1;
      while (low < high) {
        const middle = Math.ceil((low + high) / 2);
        if ((lineStarts[middle] ?? 0) <= at) {
          low = middle;
        } else {
          high = middle - 1;
        }
      }
      return low + 1;
    };
    const fail = (what: string): never => {
      throw new ShellSyntaxFailure(`${what} (строка ${lineAt(pos)})`);
    };
    const peek = (offset = 0): string => source[pos + offset] ?? '';
    const isBlank = (char: string): boolean => char === ' ' || char === '\t' || char === '\r';
    const isMeta = (char: string): boolean => char === '' || ' \t\r\n;&|()<>'.includes(char);

    const skipBlanks = (): void => {
      for (;;) {
        const char = peek();
        if (isBlank(char)) {
          pos += 1;
        } else if (char === '\\' && peek(1) === '\n') {
          pos += 2;
        } else if (char === '#') {
          while (pos < length && source[pos] !== '\n') {
            pos += 1;
          }
        } else {
          return;
        }
      }
    };

    const readHeredocBodies = (): void => {
      while (pending.length > 0) {
        const heredoc = pending.shift() as PendingHeredoc;
        let body = '';
        for (;;) {
          if (pos >= length) {
            fail(`незакрытый here-документ <<${heredoc.delimiter}`);
          }
          const end = source.indexOf('\n', pos);
          const line = source.slice(pos, end === -1 ? length : end);
          pos = end === -1 ? length : end + 1;
          if ((heredoc.stripTabs ? line.replace(/^\t+/, '') : line) === heredoc.delimiter) {
            break;
          }
          body += `${heredoc.stripTabs ? line.replace(/^\t+/, '') : line}\n`;
        }
        heredoc.fill(body, heredoc.quoted ? [] : scan(body).heredocBody());
      }
    };
    const newline = (): void => {
      pos += 1;
      readHeredocBodies();
    };
    /** Пробелы, комментарии и переводы строк (после `&&`, `|`, внутри `[[ ]]`). */
    const skipLinebreaks = (): void => {
      for (;;) {
        skipBlanks();
        if (peek() !== '\n') {
          return;
        }
        newline();
      }
    };
    /** Разделители команд списка: перевод строки, `;` (не `;;`/`;&`), `&` (не `&&`/`&>`). */
    const skipSeparators = (): void => {
      for (;;) {
        skipBlanks();
        const char = peek();
        if (char === '\n') {
          newline();
        } else if (char === ';' && peek(1) !== ';' && peek(1) !== '&') {
          pos += 1;
        } else if (char === '&' && peek(1) !== '&' && peek(1) !== '>') {
          pos += 1;
        } else {
          return;
        }
      }
    };

    /** Ключевое слово на месте команды — без чтения: только неэкранированный текст до метазнака. */
    const peekReserved = (): string | null => {
      let end = pos;
      while (end < length && !isMeta(source[end] ?? '') && !`'"\\$\``.includes(source[end] ?? '')) {
        end += 1;
      }
      const word = source.slice(pos, end);
      const after = source[end] ?? '';
      if (end === pos || !isMeta(after)) {
        return null;
      }
      const reserved: readonly string[] = SHELL_RESERVED_WORDS;
      return reserved.includes(word) ? word : null;
    };
    const expectReserved = (word: string): void => {
      skipBlanks();
      if (peekReserved() !== word) {
        fail(`ожидалось ${word}`);
      }
      pos += word.length;
    };
    const expectChar = (char: string): void => {
      if (peek() !== char) {
        fail(`ожидалось ${char}`);
      }
      pos += 1;
    };

    // --- слова ---------------------------------------------------------------

    const readBacktick = (quoted: boolean): ShellWordPart => {
      let decoded = '';
      let index = pos + 1;
      for (;;) {
        if (index >= length) {
          return fail('незакрытая обратная кавычка');
        }
        const char = source[index] ?? '';
        if (char === '`') {
          break;
        }
        if (char === '\\') {
          const next = source[index + 1] ?? '';
          decoded += '\\`$'.includes(next) || (quoted && next === '"') ? next : `\\${next}`;
          index += 2;
          continue;
        }
        decoded += char;
        index += 1;
      }
      pos = index + 1;
      return { kind: 'command', body: scan(decoded).list(), quoted };
    };

    /** `((` … `))` после открывающих скобок: подстановки внутри. */
    const readArithmetic = (): ShellCommand[] => {
      const nested: ShellCommand[] = [];
      let depth = 0;
      for (;;) {
        const char = peek();
        if (char === '') {
          return fail('незакрытое ((');
        }
        if (char === '(') {
          depth += 1;
          pos += 1;
        } else if (char === ')') {
          if (depth === 0) {
            if (peek(1) !== ')') {
              return fail('ожидалось ))');
            }
            pos += 2;
            return nested;
          }
          depth -= 1;
          pos += 1;
        } else if (char === '$') {
          nested.push(...nestedOf(readDollar(false)));
        } else if (char === '`') {
          nested.push(...nestedOf(readBacktick(false)));
        } else if (char === '\\') {
          pos += 2;
        } else if (char === '\n') {
          pos += 1;
        } else {
          pos += 1;
        }
      }
    };

    const nestedOf = (part: ShellWordPart): readonly ShellCommand[] =>
      part.kind === 'command' ? part.body : part.kind === 'literal' ? [] : part.nested;

    const readDollar = (quoted: boolean): ShellWordPart => {
      const next = peek(1);
      if (next === '(' && peek(2) === '(') {
        pos += 3;
        return { kind: 'arithmetic', nested: readArithmetic(), quoted };
      }
      if (next === '(') {
        pos += 2;
        const body = parseList(new Set([')']));
        expectChar(')');
        return { kind: 'command', body, quoted };
      }
      if (next === '{') {
        pos += 2;
        const nameMatch = /^(?:[#!]?(?:[A-Za-z_][A-Za-z0-9_]*|[0-9]+|[@*#?$!-]))/.exec(source.slice(pos));
        const name = nameMatch?.[0] ?? '';
        const nested: ShellCommand[] = [];
        for (;;) {
          const char = peek();
          if (char === '') {
            return fail('незакрытая подстановка ${');
          }
          if (char === '}') {
            pos += 1;
            break;
          }
          if (char === '\\') {
            pos += 2;
          } else if (char === '$') {
            nested.push(...nestedOf(readDollar(quoted)));
          } else if (char === '`') {
            nested.push(...nestedOf(readBacktick(quoted)));
          } else if (char === '"') {
            pos += 1;
            for (const part of readQuoted('"')) {
              nested.push(...nestedOf(part));
            }
          } else if (char === "'" && !quoted) {
            const end = source.indexOf("'", pos + 1);
            if (end === -1) {
              return fail('незакрытая одинарная кавычка');
            }
            pos = end + 1;
          } else {
            pos += 1;
          }
        }
        return { kind: 'parameter', name: name.replace(/^[#!]/, ''), quoted, nested };
      }
      const simple = /^(?:[A-Za-z_][A-Za-z0-9_]*|[0-9@*#?$!-])/.exec(source.slice(pos + 1))?.[0];
      if (simple !== undefined) {
        pos += 1 + simple.length;
        return { kind: 'parameter', name: simple, quoted, nested: [] };
      }
      pos += 1;
      return { kind: 'literal', text: '$', quoted };
    };

    /** Содержимое двойных кавычек до `terminator` (`null` — до конца текста: тело here-документа). */
    const readQuoted = (terminator: '"' | null): ShellWordPart[] => {
      const parts: ShellWordPart[] = [];
      let text = '';
      const flush = (): void => {
        if (text !== '') {
          parts.push({ kind: 'literal', text, quoted: true });
          text = '';
        }
      };
      const escapes = terminator === null ? '\\$`' : '"\\$`';
      for (;;) {
        const char = peek();
        if (char === '') {
          if (terminator !== null) {
            fail('незакрытая двойная кавычка');
          }
          break;
        }
        if (char === terminator) {
          pos += 1;
          break;
        }
        if (char === '\\') {
          const next = peek(1);
          if (next === '\n') {
            pos += 2;
          } else if (escapes.includes(next) && next !== '') {
            text += next;
            pos += 2;
          } else {
            text += '\\';
            pos += 1;
          }
        } else if (char === '`') {
          flush();
          parts.push(readBacktick(true));
        } else if (char === '$') {
          flush();
          const part = readDollar(true);
          if (part.kind === 'literal') {
            text += part.text;
          } else {
            parts.push(part);
          }
        } else {
          text += char;
          pos += 1;
        }
      }
      flush();
      return parts;
    };

    const readWord = (): ShellWord => {
      const start = pos;
      const parts: ShellWordPart[] = [];
      let text = '';
      let textQuoted = false;
      const add = (value: string, quoted: boolean): void => {
        if (text !== '' && textQuoted !== quoted) {
          parts.push({ kind: 'literal', text, quoted: textQuoted });
          text = '';
        }
        text += value;
        textQuoted = quoted;
      };
      const push = (part: ShellWordPart): void => {
        if (text !== '') {
          parts.push({ kind: 'literal', text, quoted: textQuoted });
          text = '';
        }
        parts.push(part);
      };
      for (;;) {
        const char = peek();
        if (char === '\\') {
          const next = peek(1);
          if (next === '\n') {
            pos += 2;
          } else if (next === '') {
            add('\\', false);
            pos += 1;
          } else {
            add(next, true);
            pos += 2;
          }
          continue;
        }
        if (char === "'") {
          const end = source.indexOf("'", pos + 1);
          if (end === -1) {
            fail('незакрытая одинарная кавычка');
          }
          add(source.slice(pos + 1, end), true);
          if (end === pos + 1 && text === '') {
            push({ kind: 'literal', text: '', quoted: true });
          }
          pos = end + 1;
          continue;
        }
        if (char === '$' && peek(1) === "'") {
          let value = '';
          let index = pos + 2;
          for (;;) {
            if (index >= length) {
              fail("незакрытая кавычка $'");
            }
            const inner = source[index] ?? '';
            if (inner === "'") {
              break;
            }
            if (inner === '\\') {
              const escaped = source[index + 1] ?? '';
              value +=
                ({ n: '\n', t: '\t', r: '\r', '\\': '\\', "'": "'", '"': '"' } as Record<string, string>)[
                  escaped
                ] ?? `\\${escaped}`;
              index += 2;
              continue;
            }
            value += inner;
            index += 1;
          }
          add(value, true);
          if (value === '' && text === '') {
            push({ kind: 'literal', text: '', quoted: true });
          }
          pos = index + 1;
          continue;
        }
        if (char === '$' && peek(1) === '"') {
          pos += 1;
          continue;
        }
        if (char === '"') {
          pos += 1;
          const inner = readQuoted('"');
          if (inner.length === 0) {
            push({ kind: 'literal', text: '', quoted: true });
          }
          for (const part of inner) {
            if (part.kind === 'literal') {
              add(part.text, true);
            } else {
              push(part);
            }
          }
          continue;
        }
        if (char === '`') {
          push(readBacktick(false));
          continue;
        }
        if (char === '$') {
          const part = readDollar(false);
          if (part.kind === 'literal') {
            add(part.text, false);
          } else {
            push(part);
          }
          continue;
        }
        if ((char === '<' || char === '>') && peek(1) === '(' && pos === start) {
          pos += 2;
          const body = parseList(new Set([')']));
          expectChar(')');
          push({ kind: 'command', body, quoted: false });
          continue;
        }
        if (char === '(' && !textQuoted && /[@!+*?]$/.test(text)) {
          // extglob `@(a|b)`, `!(x)`: скобки — часть шаблона.
          let depth = 0;
          do {
            const inner = peek();
            if (inner === '') {
              fail('незакрытый шаблон (');
            }
            depth += inner === '(' ? 1 : inner === ')' ? -1 : 0;
            add(inner, false);
            pos += 1;
          } while (depth > 0);
          continue;
        }
        if (isMeta(char)) {
          break;
        }
        add(char, false);
        pos += 1;
      }
      if (text !== '') {
        parts.push({ kind: 'literal', text, quoted: textQuoted });
      }
      return { parts, raw: source.slice(start, pos) };
    };

    // --- перенаправления -----------------------------------------------------

    const redirectAhead = (): boolean => {
      let end = pos;
      while (/[0-9]/.test(source[end] ?? '')) {
        end += 1;
      }
      const char = source[end] ?? '';
      if (char === '<' || char === '>') {
        return !(end === pos && source[end + 1] === '(');
      }
      return end === pos && char === '&' && source[end + 1] === '>';
    };
    const readRedirect = (): ShellRedirect => {
      while (/[0-9]/.test(peek())) {
        pos += 1;
      }
      const operator =
        ['&>>', '&>', '<<<', '<<-', '<<', '<>', '<&', '>>', '>|', '>&', '<', '>'].find((candidate) =>
          source.startsWith(candidate, pos),
        ) ?? '';
      pos += operator.length;
      skipBlanks();
      const target = readWord();
      if (target.raw === '') {
        fail(`нет цели перенаправления ${operator}`);
      }
      if (operator !== '<<' && operator !== '<<-') {
        return { operator, target };
      }
      const quoted = target.parts.some((part) => part.kind !== 'literal' || part.quoted);
      const delimiter = target.parts.map((part) => (part.kind === 'literal' ? part.text : '')).join('');
      const redirect: {
        operator: string;
        target: ShellWord;
        heredoc?: NonNullable<ShellRedirect['heredoc']>;
      } = {
        operator,
        target,
      };
      pending.push({
        delimiter,
        stripTabs: operator === '<<-',
        quoted,
        fill: (body, nested) => {
          redirect.heredoc = { delimiter, quoted, body, nested };
        },
      });
      return redirect;
    };
    const readTrailingRedirects = (): ShellRedirect[] => {
      const redirects: ShellRedirect[] = [];
      for (;;) {
        skipBlanks();
        if (!redirectAhead()) {
          return redirects;
        }
        redirects.push(readRedirect());
      }
    };

    // --- команды -------------------------------------------------------------

    const compound = (
      keyword: Extract<ShellCommand, { kind: 'compound' }>['keyword'],
      line: number,
      parts: { body?: ShellCommand[]; words?: ShellWord[]; nested?: ShellCommand[]; name?: string },
    ): ShellCommand => ({
      kind: 'compound',
      keyword,
      ...(parts.name === undefined ? {} : { name: parts.name }),
      words: parts.words ?? [],
      nested: parts.nested ?? [],
      body: parts.body ?? [],
      redirects: readTrailingRedirects(),
      line,
    });

    const parseTestWords = (): ShellWord[] => {
      const words: ShellWord[] = [];
      for (;;) {
        skipLinebreaks();
        if (peekReserved() === ']]') {
          pos += 2;
          return words;
        }
        const char = peek();
        if (char === '') {
          return fail('нет ]]');
        }
        if (isMeta(char)) {
          pos += 1;
          continue;
        }
        words.push(readWord());
      }
    };

    const parseSimple = (line: number): ShellCommand => {
      const assignments: Array<{ name: string; value: ShellWord }> = [];
      const words: ShellWord[] = [];
      const redirects: ShellRedirect[] = [];
      for (;;) {
        skipBlanks();
        const char = peek();
        if (
          char === '' ||
          char === '\n' ||
          char === ';' ||
          char === '|' ||
          char === ')' ||
          (char === '&' && peek(1) !== '>')
        ) {
          break;
        }
        if (redirectAhead()) {
          redirects.push(readRedirect());
          continue;
        }
        if (char === '(') {
          const [only] = words;
          if (words.length === 1 && only !== undefined && assignments.length === 0) {
            // Определение функции `имя () тело`.
            pos += 1;
            skipBlanks();
            expectChar(')');
            skipLinebreaks();
            const body = parseCommand();
            return compound('function', line, { body: [body], name: only.raw });
          }
          return fail('неожиданная (');
        }
        const word = readWord();
        if (word.raw === '') {
          return fail(`неожиданный знак ${char}`);
        }
        const first = word.parts[0];
        const assignment =
          words.length === 0 && first?.kind === 'literal' && !first.quoted
            ? /^([A-Za-z_][A-Za-z0-9_]*)(?:\[[^\]]*\])?\+?=/.exec(first.text)
            : null;
        if (assignment !== null && first?.kind === 'literal') {
          const rest = first.text.slice(assignment[0].length);
          const valueParts = [...(rest === '' ? [] : [{ ...first, text: rest }]), ...word.parts.slice(1)];
          let value: ShellWord = { parts: valueParts, raw: word.raw.slice(assignment[0].length) };
          if (peek() === '(' && word.raw.endsWith('=')) {
            // Массив `a=(x y)`: элементы — слова, подстановки в них исполняются.
            pos += 1;
            const items: ShellWordPart[] = [];
            for (;;) {
              skipLinebreaks();
              if (peek() === ')') {
                pos += 1;
                break;
              }
              if (peek() === '') {
                fail('незакрытый массив (');
              }
              items.push(...readWord().parts);
            }
            value = { parts: items, raw: '(…)' };
          }
          assignments.push({ name: assignment[1] ?? '', value });
          continue;
        }
        words.push(word);
      }
      if (assignments.length === 0 && words.length === 0 && redirects.length === 0) {
        return fail(`пустая команда перед «${peek() || 'концом текста'}»`);
      }
      return { kind: 'simple', assignments, words, redirects, line };
    };

    const parseCommand = (): ShellCommand => {
      skipBlanks();
      const line = lineAt(pos);
      if (peek() === '(' && peek(1) === '(') {
        pos += 2;
        return compound('arithmetic', line, { nested: readArithmetic() });
      }
      if (peek() === '(') {
        pos += 1;
        const body = parseList(new Set([')']));
        expectChar(')');
        return compound('subshell', line, { body });
      }
      const reserved = peekReserved();
      if (reserved === null) {
        return parseSimple(line);
      }
      pos += reserved.length;
      switch (reserved) {
        case '!':
          return parseCommand();
        case '{': {
          const body = parseList(new Set(['}']));
          expectReserved('}');
          return compound('group', line, { body });
        }
        case '[[':
          return compound('test', line, { words: parseTestWords() });
        case 'if': {
          const body = parseList(new Set(['then']));
          expectReserved('then');
          body.push(...parseList(new Set(['elif', 'else', 'fi'])));
          for (;;) {
            skipBlanks();
            const branch = peekReserved();
            pos += (branch ?? '').length;
            if (branch === 'elif') {
              body.push(...parseList(new Set(['then'])));
              expectReserved('then');
              body.push(...parseList(new Set(['elif', 'else', 'fi'])));
            } else if (branch === 'else') {
              body.push(...parseList(new Set(['fi'])));
              expectReserved('fi');
              break;
            } else if (branch === 'fi') {
              break;
            } else {
              return fail('нет fi');
            }
          }
          return compound('if', line, { body });
        }
        case 'while':
        case 'until': {
          const body = parseList(new Set(['do']));
          expectReserved('do');
          body.push(...parseList(new Set(['done'])));
          expectReserved('done');
          return compound(reserved, line, { body });
        }
        case 'for':
        case 'select': {
          skipBlanks();
          const words: ShellWord[] = [];
          const nested: ShellCommand[] = [];
          if (peek() === '(' && peek(1) === '(') {
            pos += 2;
            nested.push(...readArithmetic());
          } else {
            if (readWord().raw === '') {
              fail(`нет имени переменной ${reserved}`);
            }
            skipLinebreaks();
            if (peekReserved() === 'in') {
              pos += 2;
              for (;;) {
                skipBlanks();
                const char = peek();
                if (char === '' || char === '\n' || char === ';') {
                  break;
                }
                words.push(readWord());
              }
            }
          }
          skipSeparators();
          expectReserved('do');
          const body = parseList(new Set(['done']));
          expectReserved('done');
          return compound(reserved, line, { body, words, nested });
        }
        case 'case': {
          skipBlanks();
          const words: ShellWord[] = [readWord()];
          skipLinebreaks();
          expectReserved('in');
          const body: ShellCommand[] = [];
          for (;;) {
            skipLinebreaks();
            if (peekReserved() === 'esac') {
              pos += 4;
              break;
            }
            if (peek() === '') {
              return fail('нет esac');
            }
            if (peek() === '(') {
              pos += 1;
            }
            for (;;) {
              skipBlanks();
              const pattern = readWord();
              if (pattern.raw === '') {
                fail('нет шаблона case');
              }
              words.push(pattern);
              skipBlanks();
              if (peek() !== '|') {
                break;
              }
              pos += 1;
            }
            expectChar(')');
            body.push(...parseList(new Set([';;', 'esac'])));
            skipBlanks();
            for (const terminator of [';;&', ';;', ';&']) {
              if (source.startsWith(terminator, pos)) {
                pos += terminator.length;
                break;
              }
            }
          }
          return compound('case', line, { body, words });
        }
        case 'function': {
          skipBlanks();
          const name = readWord().raw;
          skipBlanks();
          if (peek() === '(') {
            pos += 1;
            skipBlanks();
            expectChar(')');
          }
          skipLinebreaks();
          return compound('function', line, { body: [parseCommand()], name });
        }
        default:
          return fail(`неожиданное ${reserved}`);
      }
    };

    /** Команды списка до одного из `terminators` (не съедается) или конца текста. */
    const parseList = (terminators: ReadonlySet<string>): ShellCommand[] => {
      const commands: ShellCommand[] = [];
      for (;;) {
        skipSeparators();
        const char = peek();
        if (char === '') {
          if (terminators.size === 1 && terminators.has(')')) {
            fail('незакрытая подстановка $( или подоболочка (: нет )');
          }
          if (terminators.size > 0) {
            fail(`нет ${[...terminators].join(' или ')}`);
          }
          return commands;
        }
        if (char === ')') {
          if (terminators.has(')')) {
            return commands;
          }
          fail('лишняя )');
        }
        if (char === ';') {
          if (terminators.has(';;')) {
            return commands;
          }
          fail('лишний ;;');
        }
        const reserved = peekReserved();
        if (reserved !== null && terminators.has(reserved)) {
          return commands;
        }
        for (;;) {
          commands.push(parseCommand());
          skipBlanks();
          if (source.startsWith('&&', pos) || source.startsWith('||', pos)) {
            pos += 2;
            skipLinebreaks();
            continue;
          }
          if (peek() === '|') {
            pos += peek(1) === '&' ? 2 : 1;
            skipLinebreaks();
            continue;
          }
          break;
        }
        const after = peek();
        if (!(after === '' || after === '\n' || after === ';' || after === '&' || after === ')')) {
          fail(`неожиданный знак ${after}`);
        }
      }
    };

    return {
      list: () => {
        const commands = parseList(new Set());
        if (pending.length > 0) {
          fail(`незакрытый here-документ <<${pending[0]?.delimiter ?? ''}`);
        }
        return commands;
      },
      heredocBody: () => readQuoted(null).flatMap((part) => [...nestedOf(part)]),
    };
  };

  try {
    return { ok: true, commands: scan(script).list() };
  } catch (error) {
    if (error instanceof ShellSyntaxFailure) {
      return { ok: false, reason: error.message };
    }
    throw error;
  }
}
