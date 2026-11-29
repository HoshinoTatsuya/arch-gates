import { normalizeNodeRange } from '@hoshinotatsuya/node-guard';

/**
 * A package version range in the form that `satisfiesNodeRange`
 * (`@hoshinotatsuya/node-guard`) understands: partial semver entries are expanded into a pair
 * of comparisons by semver semantics, everything else stays as is.
 *
 *  - `~X.Y.Z` → `>=X.Y.Z <X.(Y+1).0`; `~X.Y` → `>=X.Y.0 <X.(Y+1).0`;
 *    `~X` → `>=X.0.0 <(X+1).0.0`;
 *  - `X.Y.x`, `X.Y.*`, `X.Y` → `>=X.Y.0 <X.(Y+1).0`;
 *  - `X.x`, `X.x.x`, `X.*`, `X` → `>=X.0.0 <(X+1).0.0`;
 *  - `^X` and `^X.Y` with X ≥ 1 → `>=X.Y.0 <(X+1).0.0` (not `^0.…`: in semver it is
 *    a narrow range, and the node-guard parser rejects `^0.x` on purpose).
 *
 * Why: in a manifest `@types/node` is written both as `~24.0.0` and as `24.0.x`, and the engines
 * parser rejects them — and the gate answered "outside the supported syntax" on a
 * correct entry. The upper bound is the same as in semver, so the answer "types
 * newer than the floor" is computed from the real range, not from the first version.
 * An entry the parser does not accept (a prerelease, garbage) stays
 * untouched and is rejected by it further on: "could not parse" does not become
 * "satisfies".
 *
 * Since node-guard 0.2.0 the parser understands partial entries itself, and the expansion is
 * its own `normalizeNodeRange` (one semantics instead of two: the previous copy
 * diverged from it on `^0.x` and `>=24`).
 */
export function expandPartialRange(range: string): string {
  try {
    return normalizeNodeRange(range);
  } catch {
    return range;
  }
}
