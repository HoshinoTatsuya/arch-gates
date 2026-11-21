import { parseShell } from './parse-shell';
import { PROGRAM_WRAPPERS } from './program-wrappers.constant';
import { staticWordText } from './static-word-text';
import type { ShellCommand } from './types/shell-command.type';
import type { ShellWord } from './types/shell-word.type';

/**
 * Имена команд, которые shell исполнит, выполняя `script`, — на ЭТОЙ машине, в
 * порядке появления, с повторами; путь к команде сводится к имени
 * (`/usr/local/bin/node` → `node`). Для гейта пола Node: «запускает ли джоба
 * CI node, npm, pnpm…».
 *
 * Разбор — то же дерево, что у правила «тесты группами» (`parseShell`): один
 * разборщик shell на пакет. До 0.10 здесь был свой разбор по словам рядом с
 * таким же для правила групп — два ответа на один скрипт.
 *
 *  - команды списков, конвейеров, подоболочек, групп, веток и циклов, тела
 *    функций; подстановки (`$(…)`, обратные кавычки) — раньше команды, в
 *    которой стоят; заголовки `for`/`case` — данные;
 *  - первое слово простой команды — её имя; перед ним пропускаются
 *    присваивания и обёртки PROGRAM_WRAPPERS с их ключами (`sudo`, `env`,
 *    `time -p`, `timeout 60`, `gosu user`…); `env -S '<команда>'` — команда;
 *  - `command -v|-V X` только ищет X: имя — `command`;
 *  - `sh|bash|… -c '<скрипт>'` и `eval <скрипт>` исполняют скрипт здесь же —
 *    он разбирается рекурсивно; аргументы любой другой команды (`docker`,
 *    `ssh`) — нет;
 *  - тела here-документов — данные (подстановки в теле без кавычек — команды);
 *  - имя-подстановка (`$(which node) x`) — `\u0000`: неизвестная команда, а не пропуск.
 *
 * Скрипт, который не разобран, — отказ (бросает): «не смог разобрать» и
 * «node не запускается» — разные ответы.
 *
 * Чего не видно: команды, которые запускает другая программа из своих
 * аргументов (`find -exec node`, `make`), и вызовы функций по имени.
 */
export function listShellCommandNames(script: string): string[] {
  const parsed = parseShell(script);
  if (!parsed.ok) {
    throw new Error(`${parsed.reason} — скрипт не разобран: «${script}»`);
  }
  const SHELLS = new Set(['sh', 'bash', 'dash', 'ash', 'ksh', 'zsh', 'mksh']);
  const names: string[] = [];
  const nameOf = (word: ShellWord): string => {
    const text = staticWordText(word);
    return text === null ? '\u0000' : text.slice(text.lastIndexOf('/') + 1);
  };
  const visitWord = (word: ShellWord): void => {
    for (const part of word.parts) {
      if (part.kind === 'command') {
        visit(part.body);
      } else if (part.kind !== 'literal') {
        visit(part.nested);
      }
    }
  };
  const simple = (words: readonly ShellWord[]): void => {
    const textAt = (at: number): string => {
      const word = words[at];
      return word === undefined ? '' : (staticWordText(word) ?? '\u0000');
    };
    let index = 0;
    for (;;) {
      const word = words[index];
      if (word === undefined) {
        return;
      }
      const name = nameOf(word);
      if (name === 'command' && /^-[vV]$/.test(textAt(index + 1))) {
        names.push('command');
        return;
      }
      const wrapper = PROGRAM_WRAPPERS[name];
      if (wrapper === undefined || wrapper.joinsScript === true) {
        names.push(name);
        break;
      }
      index += 1;
      while (index < words.length) {
        const text = staticWordText(words[index] as ShellWord);
        if (text === null || !text.startsWith('-') || text === '-') {
          break;
        }
        index += 1;
        if (text === '--') {
          break;
        }
        if (wrapper.scriptFlags?.includes(text)) {
          names.push(...listShellCommandNames(textAt(index)));
          return;
        }
        if (!text.includes('=') && wrapper.valued.includes(text)) {
          index += 1;
        }
      }
      while (/^[A-Za-z_][A-Za-z0-9_]*=/.test(textAt(index))) {
        index += 1;
      }
      index += wrapper.operands ?? 0;
    }
    const name = names[names.length - 1] ?? '';
    if (SHELLS.has(name)) {
      const flag = words.findIndex(
        (part, position) => position > index && /^-[A-Za-z]*c[A-Za-z]*$/.test(staticWordText(part) ?? ''),
      );
      const payload = flag === -1 ? undefined : words[flag + 1];
      if (payload !== undefined) {
        names.push(...listShellCommandNames(staticWordText(payload) ?? ''));
      }
    } else if (name === 'eval') {
      names.push(
        ...listShellCommandNames(
          words
            .slice(index + 1)
            .map((part) => staticWordText(part) ?? '')
            .join(' '),
        ),
      );
    }
  };
  const visit = (commands: readonly ShellCommand[]): void => {
    for (const command of commands) {
      if (command.kind === 'compound') {
        command.words.forEach(visitWord);
        visit(command.nested);
        visit(command.body);
      } else {
        for (const assignment of command.assignments) {
          visitWord(assignment.value);
        }
        command.words.forEach(visitWord);
        simple(command.words);
      }
      for (const redirect of command.redirects) {
        visitWord(redirect.target);
        visit(redirect.heredoc?.nested ?? []);
      }
    }
  };
  visit(parsed.commands);
  return names;
}
