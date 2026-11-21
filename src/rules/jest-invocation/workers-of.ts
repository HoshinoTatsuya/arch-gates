import type { ParsedJestArgs } from '../../types/parsed-jest-args.type';

/**
 * Число воркеров вызова: `null` — ключа нет (воркеров задаёт конфигурация),
 * `NaN` — значение не целое число (процент, подстановка, пустое). Несколько
 * `--maxWorkers` — наибольшее: правило не угадывает, какое возьмёт jest.
 * `--runInBand`/`-i` — один процесс.
 */
export const workersOf = (parsed: ParsedJestArgs): number | null => {
  const values = parsed.values.maxWorkers ?? [];
  const inBand = (parsed.values.runInBand ?? []).some((value) => value === 'true');
  if (values.length === 0) {
    return inBand ? 1 : null;
  }
  const numbers = values.map((value) => (value !== null && /^\d+$/.test(value) ? Number(value) : Number.NaN));
  return numbers.some((value) => Number.isNaN(value)) ? Number.NaN : Math.max(...numbers);
};
