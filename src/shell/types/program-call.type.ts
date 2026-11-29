import type { ShellWord } from './shell-word.type';

/**
 * A call of a sought program in a script — after assignments, wrappers (`env`,
 * `npx`, `pnpm exec`, `node <path>`, `time`…) and nested scripts (`sh -c`,
 * `eval`, `$(…)`).
 *  - `env` are the process environment variables: assignments before the command and in
 *    wrappers (`env A=1`, `cross-env A=1`) plus `export A=1` earlier in the script;
 *  - `args` are the words after the program name;
 *  - `via` is the chain of wrappers and nestings (`['sh -c', 'npx']`);
 *  - `appendedArgs`: the wrapper adds arguments at execution (`xargs`):
 *    the full argument list is not known from the text.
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
