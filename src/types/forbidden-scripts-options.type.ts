/**
 * Options of the "no forbidden scripts" rule (`noForbiddenScripts`, `evaluateForbiddenScripts`).
 *  - `scripts` are Unicode script names as `\p{Script=…}` accepts them (`Cyrillic`, `Greek`,
 *    `Han`…); an empty list or an unknown name is a refusal, not "nothing is forbidden";
 *  - `allowFiles` are the declared translations (`README.ru.md`): exact paths from the root
 *    with `/`. Each one must exist, otherwise it is a stale allowance — a typo must not
 *    silently allow a file;
 *  - `minFiles` is the lower bound of the checked text files: "no violations" on an empty
 *    sample is indistinguishable from a clean repository.
 */
export interface ForbiddenScriptsOptions {
  readonly scripts: readonly string[];
  readonly allowFiles?: readonly string[];
  readonly minFiles: number;
}
