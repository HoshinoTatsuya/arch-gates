import type { ShellCommand } from './shell-command.type';
import type { ShellWord } from './shell-word.type';

/**
 * A redirection: the operator (`>`, `>>`, `2>&1` is `>&` with target `1`, `<<`…),
 * the target is a word. For a here-document the target is the delimiter, and `heredoc` is the body and
 * the substitutions in it (only with an unquoted delimiter: `<<'EOF'` is data).
 */
export interface ShellRedirect {
  readonly operator: string;
  readonly target: ShellWord;
  readonly heredoc?: {
    readonly delimiter: string;
    readonly quoted: boolean;
    readonly body: string;
    readonly nested: readonly ShellCommand[];
  };
}
