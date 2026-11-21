import type { ReasonedAllowlist } from '../types/reasoned-allowlist.type';

/**
 * Allowlist в двух формах: `{файл: число}` — прежний формат проектов (так
 * хранят multi-declaration самописные гейты) и `{файл: {count, reason}}`.
 * Числовая запись получает причину-заглушку `<без причины: прежний формат>`
 * ТОЛЬКО если она есть в замороженной базе (`legacyBaseline`: числовые записи
 * на день перевода) с числом не меньше: перевод на библиотеку не требует
 * переписать списки, но НОВАЯ числовая запись (`"x.ts": 3`) — необъяснённая.
 * До 0.10 заглушку получала любая числовая запись, и «причина названа»
 * проходила без причины.
 */
export const LEGACY_REASON = '<без причины: прежний формат>';

/**
 * Запись не той формы (`null`, строка, `{count: 'x'}`) не роняет сверку
 * (`entry.count` на `null` — TypeError, и гейт отвечал стеком), а становится
 * необъяснённой: причина `''`, число — 0, если оно не целое неотрицательное.
 * Значит, запись краснеет в «у каждого допущения названа причина» и не
 * допускает ни одной находки. Сам allowlist не объект — отказ с названием
 * формы, а не «записей нет».
 */
export function normalizeAllowlist(
  raw: Readonly<Record<string, number | { count: number; reason: string }>>,
  legacyBaseline: Readonly<Record<string, number>> = {},
): ReasonedAllowlist {
  const shape: unknown = raw;
  if (typeof shape !== 'object' || shape === null || Array.isArray(shape)) {
    throw new Error(`allowlist не объект {файл: запись}: ${JSON.stringify(shape)}`);
  }
  const countOf = (value: unknown): number =>
    typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : 0;
  return Object.fromEntries(
    Object.entries(raw).map(([file, entry]): [string, { count: number; reason: string }] => {
      const value: unknown = entry;
      if (typeof value === 'number') {
        const frozen = legacyBaseline[file];
        const inBaseline = typeof frozen === 'number' && frozen >= countOf(value);
        return [file, { count: countOf(value), reason: inBaseline ? LEGACY_REASON : '' }];
      }
      if (typeof value !== 'object' || value === null) {
        return [file, { count: 0, reason: '' }];
      }
      const record = value as { count?: unknown; reason?: unknown };
      return [
        file,
        { count: countOf(record.count), reason: typeof record.reason === 'string' ? record.reason : '' },
      ];
    }),
  );
}
