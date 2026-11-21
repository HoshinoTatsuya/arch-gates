/** Итог одного правила для отчёта: имя правила и строки нарушений, как их отдаёт `evaluate*`. */
export interface GateRun {
  readonly rule: string;
  readonly violations: readonly string[];
}
