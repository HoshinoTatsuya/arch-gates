import type { ShellWord } from './shell-word.type';

/**
 * Вызов искомой программы в скрипте — после присваиваний, обёрток (`env`,
 * `npx`, `pnpm exec`, `node <путь>`, `time`…) и вложенных скриптов (`sh -c`,
 * `eval`, `$(…)`).
 *  - `env` — переменные окружения процесса: присваивания перед командой и в
 *    обёртках (`env A=1`, `cross-env A=1`) плюс `export A=1` раньше в скрипте;
 *  - `args` — слова после имени программы;
 *  - `via` — цепочка обёрток и вложений (`['sh -c', 'npx']`);
 *  - `appendedArgs` — обёртка добавляет аргументы при исполнении (`xargs`):
 *    полный список аргументов из текста не известен.
 */
export interface ProgramCall {
  readonly program: string;
  readonly env: Readonly<Record<string, ShellWord>>;
  readonly args: readonly ShellWord[];
  readonly via: readonly string[];
  readonly appendedArgs: boolean;
  readonly line: number;
  readonly text: string;
}
