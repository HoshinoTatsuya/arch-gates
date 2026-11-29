import type { ShellRedirect } from './shell-redirect.type';
import type { ShellWord } from './shell-word.type';

/**
 * A command of a parsed script. Pipelines and lists (`|`, `&&`, `;`, `&`)
 * are reduced to a sequence of commands: the rules need the CALL of a program, not
 * the order of execution.
 *  - `simple`: assignments before the command, words, redirections;
 *  - `compound`: a compound command: `body` is all nested lists in order
 *    (the condition and branches of `if`, a loop body, `case` branches, a function body, a subshell,
 *    a group), `words` is the header data (the list of `for … in`, the word and the patterns of
 *    `case`, the operands of `[[ … ]]`), `nested` are the substitutions executed in the
 *    header (`(( $(f) < 2 ))`).
 */
export type ShellCommand =
  | {
      readonly kind: 'simple';
      readonly assignments: ReadonlyArray<{ readonly name: string; readonly value: ShellWord }>;
      readonly words: readonly ShellWord[];
      readonly redirects: readonly ShellRedirect[];
      /** Line number of the start of the command in the parsed text (from 1). */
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
