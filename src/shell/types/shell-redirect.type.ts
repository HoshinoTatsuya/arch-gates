import type { ShellCommand } from './shell-command.type';
import type { ShellWord } from './shell-word.type';

/**
 * Перенаправление: оператор (`>`, `>>`, `2>&1` — `>&` с целью `1`, `<<`…),
 * цель — слово. У here-документа цель — разделитель, а `heredoc` — тело и
 * подстановки в нём (только при разделителе без кавычек: `<<'EOF'` — данные).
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
