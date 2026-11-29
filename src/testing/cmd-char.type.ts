/** A character after cmd.exe parsing: `literal` means escaped with `^` or inside quotes. */
export type CmdChar = { readonly ch: string; readonly literal: boolean };
