/**
 * Итог гейта над деревом. Четыре ответа, а не один «нарушений нет»:
 * `sampleSize` отличает «проверено, чисто» от «проверять было нечего»,
 * `stale` — запись allowlist, за которой больше нечего прятать (за ней
 * спрячется следующий нарушитель с тем же путём), `unexplained` — допущение
 * без причины.
 */
export interface GateResult {
  readonly sampleSize: number;
  readonly violations: readonly string[];
  readonly stale: readonly string[];
  readonly unexplained: readonly string[];
}
