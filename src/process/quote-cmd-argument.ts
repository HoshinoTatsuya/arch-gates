/**
 * An argument for the line `cmd.exe /d /s /c "…"` with which the wrapper
 * `node_modules/.bin/<name>.cmd` is launched. Quotes by themselves do not protect against cmd.exe:
 * `%VAR%` is expanded inside them too, `&`/`|` after a pair of quotes cut the command.
 * Hence: first the rules of argv parsing by the program (backslashes before a
 * quote are doubled, a quote becomes `\"`, trailing backslashes are doubled),
 * then quotes around it, then `^` before EACH metacharacter, including the
 * quotes themselves — cmd.exe never enters quote mode and removes each `^`.
 * A `.cmd` wrapper passes the arguments on through `%*`, and cmd.exe parses the
 * line a second time — the escaping is double. A `%` after `^` does not form a
 * variable name without `^`, and an undefined variable in a command line stays
 * as is: `%PATH%` arrives at the program literally.
 *
 * A line break cannot be expressed in a cmd.exe command line — a refusal.
 */
export const quoteCmdArgument = (arg: string): string => {
  if (/[\r\n\0]/.test(arg)) {
    throw new Error(`an argument with a line break cannot be passed through cmd.exe: ${JSON.stringify(arg)}`);
  }
  // cmd.exe metacharacters: each one is escaped with `^`, otherwise cmd parses it itself.
  const CMD_META = /([()\][%!^"`<>&|;, *?])/g;
  const msvcrt = arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, '$1$1');
  return `"${msvcrt}"`.replace(CMD_META, '^$1').replace(CMD_META, '^$1');
};
