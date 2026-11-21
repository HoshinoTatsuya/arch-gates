import type { ShellRedirect } from './shell-redirect.type';
import type { ShellWord } from './shell-word.type';

/**
 * Команда разобранного скрипта. Конвейеры и списки (`|`, `&&`, `;`, `&`)
 * сведены в последовательность команд: правилам нужен ВЫЗОВ программы, а не
 * порядок исполнения.
 *  - `simple` — присваивания перед командой, слова, перенаправления;
 *  - `compound` — составная команда: `body` — все вложенные списки по порядку
 *    (условие и ветки `if`, тело цикла, ветки `case`, тело функции, подоболочка,
 *    группа), `words` — данные заголовка (список `for … in`, слово и шаблоны
 *    `case`, операнды `[[ … ]]`), `nested` — подстановки, исполняемые в
 *    заголовке (`(( $(f) < 2 ))`).
 */
export type ShellCommand =
  | {
      readonly kind: 'simple';
      readonly assignments: ReadonlyArray<{ readonly name: string; readonly value: ShellWord }>;
      readonly words: readonly ShellWord[];
      readonly redirects: readonly ShellRedirect[];
      /** Номер строки начала команды в разобранном тексте (с 1). */
      readonly line: number;
    }
  | {
      readonly kind: 'compound';
      readonly keyword:
        | 'subshell'
        | 'group'
        | 'if'
        | 'while'
        | 'until'
        | 'for'
        | 'select'
        | 'case'
        | 'function'
        | 'arithmetic'
        | 'test';
      readonly name?: string;
      readonly words: readonly ShellWord[];
      readonly nested: readonly ShellCommand[];
      readonly body: readonly ShellCommand[];
      readonly redirects: readonly ShellRedirect[];
      readonly line: number;
    };
