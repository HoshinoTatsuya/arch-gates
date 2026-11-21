import type { ParsedJestArgs } from '../../types/parsed-jest-args.type';

/** Значение `--config`/`-c` вызова: строка, `null` — подстановка, `undefined` — ключа нет. */
export const configArgOf = (parsed: ParsedJestArgs): string | null | undefined => {
  const values = parsed.values.config ?? [];
  return values.length === 0 ? undefined : (values[values.length - 1] ?? null);
};
