/**
 * The place of a violation from a gate line: `file:line: text`, `file: text`,
 * `package.json › scripts.test: text` (a place inside the file is part of the text).
 * A line without a file path gives `file: null`: in the report it goes without a place rather than
 * getting lost.
 */
export function violationLocation(violation: string): {
  readonly file: string | null;
  readonly line: number | null;
  readonly message: string;
} {
  const match =
    /^([^\s:›]+?\.[\w-]+|[^\s:›]+\/[^\s:›]+|Dockerfile|Jenkinsfile|\.[\w.-]+)(?::(\d+))?(?:\s›\s[^:]+)?:\s(.*)$/s.exec(
      violation,
    );
  if (match === null || match[1] === undefined) {
    return { file: null, line: null, message: violation };
  }
  return {
    file: match[1].replace(/#.*$/, ''),
    line: match[2] === undefined ? null : Number(match[2]),
    message: violation,
  };
}
