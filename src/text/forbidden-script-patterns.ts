/**
 * One regular expression per forbidden script, `\p{Script=<name>}` with the `u` flag.
 * An empty list is a refusal: a rule that forbids nothing would answer "clean" about
 * every repository. A name is first checked to be a plain word (`Cyrillic`,
 * `Old_Italic`): a name like `Latin}|x` would otherwise become part of the regular
 * expression. An unknown name is not caught: the `SyntaxError` of the engine is the
 * refusal, and swallowing it would turn a typo into "nothing is forbidden".
 */
export function forbiddenScriptPatterns(scripts: readonly string[]): readonly {
  readonly script: string;
  readonly pattern: RegExp;
}[] {
  if (scripts.length === 0) {
    throw new Error('noForbiddenScripts: the scripts list is empty — nothing would be forbidden');
  }
  return scripts.map((script) => {
    if (!/^[A-Za-z][A-Za-z_]*$/.test(script)) {
      throw new Error(`noForbiddenScripts: "${script}" is not a Unicode script name`);
    }
    return { script, pattern: new RegExp(String.raw`\p{Script=${script}}`, 'u') };
  });
}
