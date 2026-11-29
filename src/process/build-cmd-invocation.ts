import { quoteCmdArgument } from './quote-cmd-argument';

/**
 * Launching the wrapper `node_modules/.bin/<name>.cmd` on Windows. Node does not launch a `.cmd`
 * without a shell (EINVAL, CVE-2024-27980), and `shell: true` with an array
 * of arguments since Node 24 gives DeprecationWarning DEP0190 (a refusal in the future) and
 * joins the arguments without escaping. So the line for cmd.exe is built by the
 * library: `cmd.exe /d /s /c "<program> <arguments>"` with
 * `windowsVerbatimArguments` — Node passes it as is. The program is without
 * quotes, with `^` before metacharacters; the arguments go through `quoteCmdArgument`.
 */
export const buildCmdInvocation = (
  wrapper: string,
  args: readonly string[],
  comspec: string = process.env.comspec ?? 'cmd.exe',
): { readonly command: string; readonly args: readonly string[] } => {
  if (/[\r\n\0"]/.test(wrapper)) {
    throw new Error(
      `the wrapper path cannot be expressed in a cmd.exe command line: ${JSON.stringify(wrapper)}`,
    );
  }
  const program = wrapper.replace(/([()\][%!^"`<>&|;, *?])/g, '^$1');
  const line = [program, ...args.map(quoteCmdArgument)].join(' ');
  return { command: comspec, args: ['/d', '/s', '/c', `"${line}"`] };
};
