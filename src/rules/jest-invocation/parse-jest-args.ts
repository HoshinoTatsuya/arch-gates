import { staticWordText } from '../../shell/static-word-text';
import type { ShellWord } from '../../shell/types/shell-word.type';
import type { JestCliOption } from '../../types/jest-cli-option.type';
import type { ParsedJestArgs } from '../../types/parsed-jest-args.type';

/**
 * jest arguments by the table of its flags — by the same rule as yargs:
 *  - `--flag=value`, `--flag value`; kebab-case (`--max-workers`) is
 *    the same flag as camelCase; `--no-flag` is `false`;
 *  - a `boolean` flag takes as a value only a following `true`/`false`, any
 *    other word is positional (`--bail 1` is the path pattern `1`);
 *  - `array` takes all words up to the next flag;
 *  - short ones: `-w16`, `-w=16`, `-w 16`, clusters (`-iw4`) — as yargs-parser does;
 *  - `--`: only positional ones after it.
 * An unknown flag is a "not parsed" refusal: yargs would take the next word as its
 * value, and a path turned into a value would make a targeted run a full one
 * (and jest would refuse on the unknown flag — the gate does not guess how it ends).
 */
export function parseJestArgs(
  args: readonly ShellWord[],
  options: Readonly<Record<string, JestCliOption>>,
): ParsedJestArgs {
  const builtIns: Record<string, JestCliOption> = {
    help: { type: 'boolean', alias: 'h' },
    version: { type: 'boolean' },
  };
  const table: Record<string, JestCliOption> = { ...builtIns, ...options };
  const byAlias = new Map<string, string>();
  for (const [name, option] of Object.entries(table)) {
    if (option.alias !== undefined) {
      byAlias.set(option.alias, name);
    }
  }
  const canonical = (raw: string): string | undefined => {
    const camel = raw.replace(/-([a-z])/g, (_match, letter: string) => letter.toUpperCase());
    if (table[camel] !== undefined) {
      return camel;
    }
    return byAlias.get(raw) ?? byAlias.get(camel);
  };
  const positional: Array<string | null> = [];
  const values: Record<string, Array<string | null>> = {};
  const problems: string[] = [];
  const record = (name: string, value: string | null): void => {
    values[name] = [...(values[name] ?? []), value];
  };
  const texts = args.map((word) => staticWordText(word));
  const isFlag = (text: string | null | undefined): boolean =>
    text !== null && text !== undefined && text.startsWith('-') && text !== '-';

  let index = 0;
  /** The value of a flag: built-in, otherwise the next word (for an array, all up to a flag). */
  const takeValue = (
    name: string,
    option: JestCliOption,
    inline: string | undefined,
    shown: string,
  ): void => {
    if (inline !== undefined) {
      record(name, inline);
      return;
    }
    if (option.type === 'boolean') {
      const next = texts[index];
      if (next === 'true' || next === 'false') {
        record(name, next);
        index += 1;
      } else {
        record(name, 'true');
      }
      return;
    }
    if (index >= texts.length || isFlag(texts[index])) {
      problems.push(`jest flag ${shown} without a value`);
      return;
    }
    record(name, texts[index] ?? null);
    index += 1;
    while (option.type === 'array' && index < texts.length && !isFlag(texts[index])) {
      record(name, texts[index] ?? null);
      index += 1;
    }
  };

  while (index < texts.length) {
    const text = texts[index];
    const word = args[index] as ShellWord;
    index += 1;
    if (text === null || text === undefined) {
      // A substitution: a flag if the text before it is `--flag=` (the value is unknown);
      // `-$X`/`--$X` is a flag whose name cannot be determined.
      const first = word.parts[0];
      const prefix = first?.kind === 'literal' ? first.text : '';
      const inlineName = /^--([A-Za-z][\w-]*)=/.exec(prefix)?.[1];
      const name = inlineName === undefined ? undefined : canonical(inlineName);
      if (name !== undefined) {
        record(name, null);
      } else if (prefix.startsWith('-')) {
        problems.push(`jest flag ${word.raw} is set by a substitution: not parsed`);
      } else {
        positional.push(null);
      }
      continue;
    }
    if (!isFlag(text)) {
      positional.push(text);
      continue;
    }
    if (text === '--') {
      positional.push(...texts.slice(index).map((item) => item ?? null));
      break;
    }
    if (text.startsWith('--')) {
      const body = text.slice(2);
      const equals = body.indexOf('=');
      const rawName = equals === -1 ? body : body.slice(0, equals);
      const inline = equals === -1 ? undefined : body.slice(equals + 1);
      const direct = canonical(rawName);
      const negated =
        direct === undefined && /^no-?[a-zA-Z]/.test(rawName)
          ? canonical(rawName.replace(/^no-?/, '').replace(/^[A-Z]/, (c) => c.toLowerCase()))
          : undefined;
      if (direct !== undefined) {
        takeValue(direct, table[direct] as JestCliOption, inline, `--${rawName}`);
      } else if (negated !== undefined && table[negated]?.type === 'boolean') {
        record(negated, 'false');
      } else {
        const next = texts[index];
        problems.push(
          inline === undefined && index < texts.length && !isFlag(next)
            ? `jest flag --${rawName} is unknown, and the word after it (${args[index]?.raw ?? ''}) is its value or a path: not parsed`
            : `jest flag --${rawName} is unknown: not parsed`,
        );
        if (inline === undefined && index < texts.length && !isFlag(next)) {
          index += 1;
        }
      }
      continue;
    }
    // Short flags — the way yargs-parser reads a cluster: a letter takes the rest
    // if it starts with `=`, a number (`-w16`) or a non-letter (`-w%`); otherwise
    // the letter stands by itself (a flag with a value gets an empty value), and
    // the last letter takes the next word (`-iw 4`).
    const letters = text.slice(1);
    for (let at = 0; at < letters.length; at += 1) {
      const letter = letters[at] ?? '';
      const name = canonical(letter);
      if (name === undefined) {
        problems.push(`jest flag -${letter} (in ${text}) is unknown: not parsed`);
        break;
      }
      const option = table[name] as JestCliOption;
      const rest = letters.slice(at + 1);
      if (rest.startsWith('=')) {
        record(name, rest.slice(1));
        break;
      }
      if (rest !== '' && (/^-?\d+(?:\.\d*)?$/.test(rest) || /^\W/.test(rest))) {
        record(name, rest);
        break;
      }
      if (rest === '') {
        takeValue(name, option, undefined, `-${letter}`);
      } else {
        record(name, option.type === 'boolean' ? 'true' : '');
      }
    }
  }
  return { positional, values, problems };
}
