/**
 * Whether a jest selection pattern (positional or `--testPathPatterns`) narrows the run.
 * It does not for a substitution (`"$F"`: empty = the whole suite, the 09.11 incident), for a pattern
 * without a single letter (`.`, `*`, `''`, `1` from `--bail 1`: it names no file by
 * name) and for a pattern that EVERY test of the project matches (jest
 * compares it with the absolute path as a case-insensitive regular expression). A pattern
 * that is not a regular expression is `invalid`: jest will not accept it.
 */
export function patternNarrows(
  pattern: string | null,
  testFiles: () => readonly string[],
): boolean | 'invalid' {
  if (pattern === null || !/\p{L}/u.test(pattern)) {
    return false;
  }
  let compiled: RegExp;
  try {
    compiled = new RegExp(pattern, 'i');
  } catch {
    return 'invalid';
  }
  const files = testFiles();
  return files.length < 2 || !files.every((file) => compiled.test(file.replaceAll('\\', '/')));
}
