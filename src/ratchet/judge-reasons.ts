import { PLACEHOLDER_REASON_PHRASES } from './placeholder-reason-phrases.constant';

/**
 * The judgement of the reasons of one allowlist: `key → verdict` for each
 * unexplained entry (an entry absent from the answer is explained).
 *  - not a string or shorter than `minReasonLength` (without the group label) — the verdict is the
 *    key itself, as before;
 *  - without placeholder words (`PLACEHOLDER_REASON_PHRASES`) and the entry's own name
 *    less than the threshold is left in the reason — "placeholder";
 *  - the same reason (case, spaces, punctuation, Cyrillic io/ie and the entry name are not
 *    distinguished) on several entries — EACH one is unexplained, with a list:
 *    one phrase for many entries does not tell a placeholder from a reason, and the length
 *    threshold lets it through. An honest shared reason is an explicit group:
 *    `[group <name>] <reason>`; the label lifts only the match, the threshold and the
 *    placeholders judge the text after it.
 * `exempt` are reasons outside the judgement (a placeholder of the format from the frozen baseline).
 */
export function judgeReasons(
  entries: readonly (readonly [string, unknown])[],
  minReasonLength: number,
  exempt: (reason: string) => boolean = () => false,
): ReadonlyMap<string, string> {
  // A word boundary for any script: `\b` in JS knows only Latin.
  const word = (source: string): RegExp =>
    new RegExp(`(?<![\\p{L}\\p{N}_])(?:${source})(?![\\p{L}\\p{N}_])`, 'giu');
  const placeholders = PLACEHOLDER_REASON_PHRASES.map(word);
  const groupMark = /^\s*\[group\s+[^\]\s][^\]]*\]\s*/iu;
  // The entry's own name in its reason explains nothing: the path and the last segment.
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
        found.length === 0 ? '' : `placeholder words (${found.map((match) => `"${match}"`).join(', ')}) and `;
      verdicts.set(
        key,
        `${key}: reason is a placeholder: without ${words}the entry name it has ${left} characters, ${minReasonLength} needed`,
      );
      continue;
    }
    if (mark === null) {
      const normalized = withoutOwnName(key, reason)
        .toLowerCase()
        // Reasons may be written in Russian: Cyrillic small io (U+0451) counts as Cyrillic small ie (U+0435).
        .replaceAll('\u0451', '\u0435')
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
        `${key}: the same reason on ${keys.length} entries (${keys.join(', ')}) — a shared phrase explains none of them; name a shared reason with a group "[group <name>] …"`,
      );
    }
  }
  return verdicts;
}
