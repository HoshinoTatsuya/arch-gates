import { type Dirent, readdirSync } from 'node:fs';
import { join, posix } from 'node:path';

/**
 * Files of the work tree that `.dockerignore` lets into the build context.
 * Paths are relative to `root`, with `/`.
 *
 * Why FILES and not rules. The gate asked git about every allowance
 * `!directory` as a whole: "something is tracked in the directory". A key file
 * put into `scripts/` and ignored by git would go into the context and into the
 * builder layer with a green gate. Only enumerating what really gets into the context
 * proves it.
 *
 * The semantics are the same as docker's (moby/patternmatcher, which BuildKit uses to filter
 * the context):
 *  - empty lines and `#` comments are skipped, `!` is an exception
 *    (back into the context), a leading `/` and `./` are stripped;
 *  - `*` is any characters except `/`, `?` is one such character, `**` is any number
 *    of levels (including zero), `\` escapes the next character, `[...]` is a character
 *    class (ranges, `[^...]`; parsed by `compileClass`);
 *  - a rule fires on the path or (through the parent result) on its
 *    directories; the last one that fired wins, with a caveat explained at
 *    `matchUsingParent`.
 * The match with real docker was verified by a build that prints the contents of the
 * context (`COPY . /ctx` + `find`), on this repository with planted
 * untracked files and on a modified `.dockerignore` with exceptions
 * through `**`: the lists matched line by line.
 *
 * An excluded directory is not walked if no exception can return
 * anything from deep inside it (`mayReturnFrom`, by pattern levels). Otherwise the walk would go
 * into `node_modules` and `.git` for hundreds of thousands of entries.
 *
 * Symbolic links are not resolved: docker puts the link itself into the context.
 */
export function listDockerContextFiles(root: string, dockerignore: string): string[] {
  type Compiled = {
    regex: RegExp;
    /** A character class may match `/`: the rule cannot be split into path levels. */
    crossesSlash: boolean;
  };
  type Rule = Compiled & {
    exception: boolean;
    /** Pattern levels (by `/`), `null` if the pattern cannot be split into levels. */
    segments: Compiled[] | null;
    /** Index of the first level with `**` (any depth after it) or -1. */
    globstarAt: number;
  };

  const escapeRegex = (text: string): string => text.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&');
  const fail = (pattern: string, why: string): never => {
    throw new Error(`.dockerignore: ${why}: ${pattern}`);
  };

  /**
   * A character class `[...]` from position `start` (at `[`), as docker understands it.
   *
   * moby/patternmatcher carries `[` and `]` into a Go regular expression (RE2)
   * AS IS, and the syntax is checked beforehand by `filepath.Match(pattern, ".")`
   * (an error is a build failure). Hence the semantics:
   *  - `[^…]` is a negation; `[!…]` is NOT a negation but a class of `!` and the rest
   *    (`filepath.Match` and RE2 know only `^`, unlike gitignore);
   *  - ranges `a-z`; `\x` is the character `x`;
   *  - a class does NOT exclude `/`: `[^a]` also matches the separator (as in RE2).
   * What `filepath.Match` rejects (an empty class, `-` or `]` in a character position,
   * an unclosed class) is a refusal, as in docker. Forms where RE2 reads a class differently
   * from `filepath.Match` (`*` and `?` inside: moby rewrites them into `[^/]*`
   * in the middle of the class; `[:alpha:]`; `\d`, `\w` and other letter escapes;
   * a reversed range is an RE2 compile error) are a parse refusal: "could not
   * parse" must not become "matched as a literal".
   */
  const compileClass = (pattern: string, start: number): { source: string; end: number; slash: boolean } => {
    let index = start + 1;
    const negated = pattern[index] === '^';
    if (negated) {
      index += 1;
    }
    const ranges: [number, number][] = [];
    const readChar = (): number => {
      let char = pattern[index];
      if (char === undefined || char === '-' || char === ']') {
        return fail(pattern, 'character class does not follow the docker syntax (filepath.Match)');
      }
      if (char === '\\') {
        index += 1;
        char = pattern[index];
        if (char === undefined) {
          return fail(pattern, 'character class is not closed');
        }
        if (/[A-Za-z0-9]/.test(char)) {
          return fail(
            pattern,
            `escape \\${char} in a class is read by docker as an RE2 class: not supported by the parser`,
          );
        }
      } else if (char === '*' || char === '?') {
        return fail(
          pattern,
          `"${char}" inside a class is rewritten by moby into a wildcard: not supported by the parser`,
        );
      } else if (char === '[' && /[:.=]/.test(pattern[index + 1] ?? '')) {
        return fail(pattern, 'POSIX class inside a character class is not supported by the parser');
      }
      const code = char.charCodeAt(0);
      if (code >= 0xd800 && code <= 0xdfff) {
        return fail(pattern, 'character outside the BMP in a character class is not supported by the parser');
      }
      index += 1;
      if (pattern[index] === undefined) {
        return fail(pattern, 'character class is not closed');
      }
      return code;
    };
    while (!(pattern[index] === ']' && ranges.length > 0)) {
      const low = readChar();
      let high = low;
      if (pattern[index] === '-') {
        index += 1;
        high = readChar();
      }
      if (high < low) {
        fail(pattern, 'character class range is reversed (RE2 does not compile it)');
      }
      ranges.push([low, high]);
    }
    const slashInside = ranges.some(([low, high]) => low <= 0x2f && 0x2f <= high);
    const body = ranges
      .map(([low, high]) =>
        low === high
          ? escapeRegex(String.fromCharCode(low))
          : `${escapeRegex(String.fromCharCode(low))}-${escapeRegex(String.fromCharCode(high))}`,
      )
      .join('');

    return { source: `[${negated ? '^' : ''}${body}]`, end: index, slash: negated !== slashInside };
  };

  const compile = (pattern: string): Compiled => {
    let source = '^';
    let crossesSlash = false;
    for (let index = 0; index < pattern.length; index += 1) {
      const char = pattern[index] ?? '';
      if (char === '*') {
        if (pattern[index + 1] === '*') {
          index += 1;
          if (pattern[index + 1] === '/') {
            index += 1;
          }
          source += index + 1 >= pattern.length ? '.*' : '(.*/)?';
        } else {
          source += '[^/]*';
        }
      } else if (char === '?') {
        source += '[^/]';
      } else if (char === '\\') {
        index += 1;
        const escaped = pattern[index];
        if (escaped === undefined) {
          return fail(pattern, '"\\" at the end of the pattern (filepath.Match rejects it)');
        }
        if (/[A-Za-z0-9]/.test(escaped)) {
          // moby puts `\x` into RE2 as is: `\d` there is a digit, `\e` is an error.
          return fail(
            pattern,
            `escape \\${escaped} is read by docker as an RE2 class: not supported by the parser`,
          );
        }
        crossesSlash ||= escaped === '/';
        source += escapeRegex(escaped);
      } else if (char === '[') {
        const compiled = compileClass(pattern, index);
        source += compiled.source;
        crossesSlash ||= compiled.slash;
        index = compiled.end;
      } else {
        source += escapeRegex(char);
      }
    }

    return { regex: new RegExp(`${source}$`), crossesSlash };
  };

  const rules: Rule[] = dockerignore
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'))
    .map((line) => {
      const exception = line.startsWith('!');
      const raw = (exception ? line.slice(1) : line).trim();
      const cleaned = posix.normalize(raw).replace(/^\/+/, '').replace(/\/+$/, '');

      const pattern = cleaned === '.' ? '' : cleaned;
      const compiled = compile(pattern);
      const parts = pattern.split('/');

      return {
        exception,
        ...compiled,
        segments: compiled.crossesSlash ? null : parts.map(compile),
        globstarAt: parts.findIndex((part) => part.includes('**')),
      };
    });

  /**
   * Whether a path is excluded, by the `MatchesUsingParentResults` algorithm from
   * moby/patternmatcher, which BuildKit uses to filter the context during the walk.
   *
   * It is NOT equal to "the last rule that matched the path or a parent": a rule
   * skipped on a parent (a plain rule is not checked while the path is already
   * excluded; an exception, while the path is not excluded) is recorded for the parent as
   * "did not match", and on descendants it is checked only against the path ITSELF. So
   * `!**\/tsconfig*.json` after `**\/dist` returns `dist/lib/tsconfig.json`,
   * although `**\/dist` matches its parent. The difference was caught by comparing with
   * real docker, not by reading the documentation.
   *
   * `parent` holds the per-rule results for the parent directory; `null` for
   * root entries (there is no parent, and no one to check parent paths for).
   */
  const matchUsingParent = (
    path: string,
    parent: boolean[] | null,
  ): { excluded: boolean; results: boolean[] } => {
    let excluded = false;
    const results = rules.map(() => false);
    rules.forEach((rule, index) => {
      let match = parent?.[index] ?? false;
      if (!match) {
        if (rule.exception !== excluded) {
          return;
        }
        match = rule.regex.test(path);
      }
      results[index] = match;
      if (match) {
        excluded = !rule.exception;
      }
    });

    return { excluded, results };
  };

  /**
   * Whether some exception can return anything from deep inside the excluded
   * directory `dir`: match a path STRICTLY deeper than it. Rule results on
   * `dir` itself are inherited by its descendants (`matchUsingParent`), so a descendant can differ
   * from `dir` only by a rule that is checked on it anew.
   *
   * Judged by pattern levels: a level without `**` matches exactly one path
   * level, so `!*.ts` (one level) returns nothing from `.git` and `node_modules`,
   * and the walk does not go there. The former check by the literal start of the
   * pattern (up to the first wildcard) found no start in `!*.ts` and led
   * the walk into `.git` and `node_modules` entirely. A level with `**` and a pattern whose class
   * may match `/` are conservatively "may": an extra walk does not
   * change the answer about files, while a skipped directory would hide a context file.
   */
  const mayReturnFrom = (dir: string): boolean => {
    const levels = dir.split('/');
    return rules.some((rule) => {
      if (!rule.exception) {
        return false;
      }
      if (rule.segments === null) {
        return true;
      }
      for (const [depth, level] of levels.entries()) {
        if (rule.globstarAt !== -1 && depth >= rule.globstarAt) {
          return true;
        }
        const segment = rule.segments[depth];
        if (segment === undefined || !segment.regex.test(level)) {
          return false;
        }
      }
      return rule.segments.length > levels.length;
    });
  };

  const files: string[] = [];
  const walk = (relativeDir: string, parent: boolean[] | null): void => {
    const entries: Dirent[] = readdirSync(join(root, relativeDir), {
      withFileTypes: true,
    });
    for (const entry of entries) {
      const path = relativeDir === '' ? entry.name : `${relativeDir}/${entry.name}`;
      const { excluded, results } = matchUsingParent(path, parent);
      if (entry.isDirectory()) {
        if (!excluded || mayReturnFrom(path)) {
          walk(path, results);
        }
        continue;
      }
      if (!excluded) {
        files.push(path);
      }
    }
  };
  walk('', null);

  return files.sort();
}
