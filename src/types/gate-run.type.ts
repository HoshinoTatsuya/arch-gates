/** The result of one rule for a report: the rule name and the violation lines, as `evaluate*` returns them. */
export interface GateRun {
  readonly rule: string;
  readonly violations: readonly string[];
}
