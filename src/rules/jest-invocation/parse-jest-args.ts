import { staticWordText } from '../../shell/static-word-text';
import type { ShellWord } from '../../shell/types/shell-word.type';
import type { JestCliOption } from '../../types/jest-cli-option.type';
import type { ParsedJestArgs } from '../../types/parsed-jest-args.type';

/**
 * Аргументы jest по таблице его ключей — тем же правилом, что yargs:
 *  - `--ключ=значение`, `--ключ значение`; kebab-case (`--max-workers`) —
 *    тот же ключ, что camelCase; `--no-ключ` — `false`;
 *  - у ключа `boolean` значение — только следующее `true`/`false`, любое
 *    другое слово — позиционное (`--bail 1` — шаблон пути `1`);
 *  - `array` забирает все слова до следующего ключа;
 *  - короткие: `-w16`, `-w=16`, `-w 16`, склейки (`-iw4`) — как yargs-parser;
 *  - `--` — дальше только позиционные.
 * Неизвестный ключ — отказ «не разобрано»: yargs взял бы следующее слово его
 * значением, и путь, превратившись в значение, сделал бы точечный прогон полным
 * (а jest отказал бы на незнакомом ключе — гейт не угадывает, чем кончится).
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
  /** Значение ключа: встроенное, иначе следующее слово (у массива — все до ключа). */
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
      problems.push(`ключ jest ${shown} без значения`);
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
      // Подстановка: ключ, если текст до неё — `--ключ=` (значение неизвестно);
      // `-$X`/`--$X` — ключ, имя которого не определить.
      const first = word.parts[0];
      const prefix = first?.kind === 'literal' ? first.text : '';
      const inlineName = /^--([A-Za-z][\w-]*)=/.exec(prefix)?.[1];
      const name = inlineName === undefined ? undefined : canonical(inlineName);
      if (name !== undefined) {
        record(name, null);
      } else if (prefix.startsWith('-')) {
        problems.push(`ключ jest ${word.raw} задан подстановкой: не разобрано`);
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
            ? `ключ jest --${rawName} неизвестен, а слово за ним (${args[index]?.raw ?? ''}) — его значение или путь: не разобрано`
            : `ключ jest --${rawName} неизвестен: не разобрано`,
        );
        if (inline === undefined && index < texts.length && !isFlag(next)) {
          index += 1;
        }
      }
      continue;
    }
    // Короткие ключи — как склейку читает yargs-parser: буква берёт остаток,
    // если он начинается с `=`, число (`-w16`) или не буква (`-w%`); иначе
    // буква — сама по себе (у ключа со значением — пустое значение), а
    // последняя буква берёт следующее слово (`-iw 4`).
    const letters = text.slice(1);
    for (let at = 0; at < letters.length; at += 1) {
      const letter = letters[at] ?? '';
      const name = canonical(letter);
      if (name === undefined) {
        problems.push(`ключ jest -${letter} (в ${text}) неизвестен: не разобрано`);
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
