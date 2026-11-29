import type { ShellCommand } from './shell-command.type';

/**
 * The result of parsing a script. Not parsed gives `ok: false` with a reason and a line:
 * "could not parse" and "no call" are different answers, and a rule must
 * judge the first one as a violation.
 */
export type ShellParse =
  | { readonly ok: true; readonly commands: readonly ShellCommand[] }
  | { readonly ok: false; readonly reason: string };
