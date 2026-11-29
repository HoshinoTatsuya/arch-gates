/**
 * The result of the "no forbidden scripts" rule: `checked` is how many text files were read
 * (allowed files and binary files are not counted), `binary` is how many files were skipped as
 * binary (a NUL byte in the first 8 KiB), `violations` are the sorted lines
 * `path:line:column — <Script> text: <excerpt>` plus stale allowances and the refusal
 * outside a git work tree.
 */
export interface ForbiddenScriptsReport {
  readonly checked: number;
  readonly binary: number;
  readonly violations: readonly string[];
}
