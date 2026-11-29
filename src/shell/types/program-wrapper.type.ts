/**
 * How a wrapper program runs a command from its arguments.
 *  - `valued` are flags followed by a separate value (`timeout -s KILL`);
 *  - `scriptFlags` are flags whose value is a shell script (`env -S`, `npx -c`);
 *  - `operands` is how many positional arguments stand before the command
 *    (`timeout 10 cmd`, `gosu user cmd`, `flock file cmd`);
 *  - `assignments`: `NAME=value` is allowed before the command (`env`, `cross-env`);
 *  - `appendsArgs`: the wrapper appends arguments at execution (`xargs`);
 *  - `joinsScript`: the arguments after the flags are joined into a shell script
 *    (`watch`, `cross-env-shell`).
 */
export interface ProgramWrapper {
  readonly valued: readonly string[];
  readonly scriptFlags?: readonly string[];
  readonly operands?: number;
  readonly assignments?: boolean;
  readonly appendsArgs?: boolean;
  readonly joinsScript?: boolean;
}
