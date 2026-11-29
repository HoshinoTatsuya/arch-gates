import { findWallClockIntervals } from '../ast/find-wall-clock-intervals';
import { parseSourceFile } from '../ast/parse-source-file';
import { listSourceFiles } from '../files/list-source-files';
import { compareAllowlist } from '../ratchet/compare-allowlist';
import type { ArchConfig } from '../types/arch-config.type';
import type { GateResult } from '../types/gate-result.type';
import type { ReasonedAllowlist } from '../types/reasoned-allowlist.type';
import { isSpecFile } from './is-production-file';

/**
 * Specs do not measure duration with the real clock: a duration measurement on
 * a busy machine is a flake, and the red colour of such a check tells nothing.
 * What counts as a measurement is `findWallClockIntervals`.
 */
export function evaluateWallClockInSpecs(
  config: ArchConfig,
  allowlist: ReasonedAllowlist,
  include: (file: string) => boolean = isSpecFile,
  minReasonLength = 30,
): GateResult & { readonly actual: Readonly<Record<string, number>> } {
  const specs = listSourceFiles(config).filter(include);
  const found = new Map(
    specs
      .map((file) => [file, findWallClockIntervals(parseSourceFile(config, file))] as const)
      .filter(([, intervals]) => intervals.length > 0),
  );
  const result = compareAllowlist(
    found,
    allowlist,
    (file, intervals) => intervals.map((interval) => `${file}:${interval.line}: ${interval.text}`),
    minReasonLength,
  );
  return {
    sampleSize: specs.length,
    ...result,
    actual: Object.fromEntries([...found].map(([file, intervals]) => [file, intervals.length])),
  };
}
