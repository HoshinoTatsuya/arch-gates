import type { ShellCommand } from './shell-command.type';

/**
 * Часть слова оболочки. `quoted` — часть стояла в кавычках (или экранирована):
 * такой текст не делится на слова и не раскрывается шаблоном.
 *  - `literal` — текст как есть (кавычки и экраны сняты);
 *  - `parameter` — `$X`, `${X…}`, `$@`, `$1`: значение известно только при
 *    исполнении; `nested` — команды, исполняемые внутри (`${X:-$(cmd)}`);
 *  - `command` — `$(…)`, обратные кавычки, `<(…)`: вложенный скрипт,
 *    исполняемый здесь же;
 *  - `arithmetic` — `$((…))`: значение вычисляется, `nested` — подстановки внутри.
 */
export type ShellWordPart =
  | { readonly kind: 'literal'; readonly text: string; readonly quoted: boolean }
  | {
      readonly kind: 'parameter';
      readonly name: string;
      readonly quoted: boolean;
      readonly nested: readonly ShellCommand[];
    }
  | { readonly kind: 'command'; readonly body: readonly ShellCommand[]; readonly quoted: boolean }
  | { readonly kind: 'arithmetic'; readonly nested: readonly ShellCommand[]; readonly quoted: boolean };
