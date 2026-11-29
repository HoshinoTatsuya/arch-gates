/**
 * The result of a gate over the tree. Four answers, not one "no violations":
 * `sampleSize` tells "checked, clean" from "there was nothing to check",
 * `stale` is an allowlist entry with nothing more to hide behind it (the next offender
 * with the same path will hide behind it), `unexplained` is an allowance
 * without a reason.
 */
export interface GateResult {
  readonly sampleSize: number;
  readonly violations: readonly string[];
  readonly stale: readonly string[];
  readonly unexplained: readonly string[];
}
