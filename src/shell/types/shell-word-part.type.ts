import type { ShellCommand } from './shell-command.type';

/**
 * A part of a shell word. `quoted`: the part stood in quotes (or was escaped):
 * such text is not split into words and is not expanded as a pattern.
 *  - `literal` is the text as is (quotes and escapes removed);
 *  - `parameter` is `$X`, `${X…}`, `$@`, `$1`: the value is known only at
 *    execution; `nested` are the commands executed inside (`${X:-$(cmd)}`);
 *  - `command` is `$(…)`, backquotes, `<(…)`: a nested script
 *    executed right here;
 *  - `arithmetic` is `$((…))`: the value is computed, `nested` are the substitutions inside.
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
