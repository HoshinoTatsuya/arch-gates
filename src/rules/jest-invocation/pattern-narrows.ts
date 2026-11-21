/**
 * Сужает ли шаблон выборки jest (позиционный или `--testPathPatterns`) прогон.
 * Нет — у подстановки (`"$F"`: пустая = весь набор, инцидент 09.11), у шаблона
 * без единой буквы (`.`, `*`, `''`, `1` из `--bail 1`: ни одного файла по имени
 * он не называет) и у шаблона, которому отвечает КАЖДЫЙ тест проекта (jest
 * сравнивает его с абсолютным путём как регулярку без учёта регистра). Шаблон,
 * который не регулярка, — `invalid`: jest его не примет.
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
