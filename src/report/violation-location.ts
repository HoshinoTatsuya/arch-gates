/**
 * Место нарушения из строки гейта: `файл:строка: текст`, `файл: текст`,
 * `package.json › scripts.test: текст` (место внутри файла — часть текста).
 * Строка без пути к файлу — `file: null`: в отчёте она идёт без места, а не
 * теряется.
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
