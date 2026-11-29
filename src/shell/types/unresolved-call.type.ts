/**
 * A command whose program cannot be determined from the text: the name is a substitution
 * (`$J`, `"$@"`, `$(which jest)`), a script `sh -c "$X"`, `eval "$X"`. This is not
 * "no program": the rule judges such a command as "not parsed".
 */
export interface UnresolvedCall {
  readonly reason: string;
  readonly line: number;
  readonly text: string;
}
