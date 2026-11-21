import { PLACEHOLDER_REASON_PHRASES } from './placeholder-reason-phrases.constant';

/**
 * Суд над причинами одного allowlist: `ключ → вердикт` для каждой
 * необъяснённой записи (запись, которой в ответе нет, объяснена).
 *  - не строка или короче `minReasonLength` (без метки группы) — вердикт сам
 *    ключ, как прежде;
 *  - без слов-заглушек (`PLACEHOLDER_REASON_PHRASES`) и имени самой записи
 *    в причине остаётся меньше порога — «заглушка»;
 *  - та же причина (регистр, пробелы, пунктуация, ё/е и имя записи не
 *    различаются) у нескольких записей — необъяснённая КАЖДАЯ, с перечнем:
 *    одна фраза на много записей не отличает заглушку от причины, а порог
 *    длины её пропускает. Честная общая причина — явной группой:
 *    `[группа <имя>] <причина>`; метка снимает только совпадение, порог и
 *    заглушки судят текст после неё.
 * `exempt` — причины вне суда (заглушка формата из замороженной базы).
 */
export function judgeReasons(
  entries: readonly (readonly [string, unknown])[],
  minReasonLength: number,
  exempt: (reason: string) => boolean = () => false,
): ReadonlyMap<string, string> {
  // Граница слова для любой письменности: `\b` в JS знает только латиницу.
  const word = (source: string): RegExp =>
    new RegExp(`(?<![\\p{L}\\p{N}_])(?:${source})(?![\\p{L}\\p{N}_])`, 'giu');
  const placeholders = PLACEHOLDER_REASON_PHRASES.map(word);
  const groupMark = /^\s*\[группа\s+[^\]\s][^\]]*\]\s*/iu;
  // Имя самой записи в её причине ничего не объясняет: путь и последний сегмент.
  const withoutOwnName = (key: string, text: string): string =>
    [
      key,
      key
        .split('/')
        .filter((part) => part !== '')
        .pop() ?? '',
    ]
      .filter((name) => name.trim() !== '')
      .reduce((rest, name) => rest.replace(word(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), ' '), text);

  const verdicts = new Map<string, string>();
  const sameText = new Map<string, string[]>();
  for (const [key, reason] of entries) {
    if (typeof reason === 'string' && exempt(reason)) {
      continue;
    }
    if (typeof reason !== 'string') {
      verdicts.set(key, key);
      continue;
    }
    const mark = groupMark.exec(reason);
    const body = mark === null ? reason : reason.slice(mark[0].length);
    if (body.trim().length < minReasonLength) {
      verdicts.set(key, key);
      continue;
    }
    const found: string[] = [];
    const stripped = placeholders.reduce(
      (rest, pattern) =>
        rest.replace(pattern, (match) => {
          found.push(match);
          return ' ';
        }),
      withoutOwnName(key, body),
    );
    const left = stripped.replace(/\s+/g, ' ').trim().length;
    if (stripped !== body && left < minReasonLength) {
      const words =
        found.length === 0 ? '' : `слов-заглушек (${found.map((match) => `«${match}»`).join(', ')}) и `;
      verdicts.set(
        key,
        `${key}: причина — заглушка: без ${words}имени записи в ней ${left} знаков, нужно ${minReasonLength}`,
      );
      continue;
    }
    if (mark === null) {
      const normalized = withoutOwnName(key, reason)
        .toLowerCase()
        .replaceAll('ё', 'е')
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim();
      sameText.set(normalized, [...(sameText.get(normalized) ?? []), key]);
    }
  }
  for (const keys of sameText.values()) {
    if (keys.length < 2) {
      continue;
    }
    for (const key of keys) {
      verdicts.set(
        key,
        `${key}: та же причина у ${keys.length} записей (${keys.join(', ')}) — общая фраза не объясняет ни одну; общую причину назовите группой «[группа <имя>] …»`,
      );
    }
  }
  return verdicts;
}
