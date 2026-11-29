import { normalizeNodeRange, satisfiesNodeRange } from '@hoshinotatsuya/node-guard';

/**
 * The lowest node version (`X.Y.Z`) that an `engines.node` range admits,
 * or `undefined` if the range admits none.
 *
 * It is computed, not tried on a list of versions: the probe "22.12.0 is not in it" is green
 * on `>=24.0.0 || <1.0.0`. Each set of the range is an intersection of half-lines, that
 * is a segment, and its lower end is either 0.0.0 (the set has no lower bound),
 * or one of the range bounds (`>=`, `^`, `=`), or the version right after it
 * (`>`). So the minimum of the union of sets is the smallest of these candidates
 * that the range admits.
 *
 * The syntax is the same as in satisfiesNodeRange (one parser for all gates):
 * an entry outside the subset is a refusal (throws), not "no minimum". The bounds
 * are taken from the EXPANDED entry (normalizeNodeRange): a partial `>=24` or `24.x`
 * does not contain its own X.Y.Z numbers, and a search over the source text would answer "admits
 * no version" on a correct entry.
 */
export function minimumNodeVersion(range: string): string | undefined {
  const bounds = [...normalizeNodeRange(range).matchAll(/(\d+)\.(\d+)\.(\d+)/g)].map((match) => [
    Number(match[1]),
    Number(match[2]),
    Number(match[3]),
  ]);
  const candidates = [
    [0, 0, 0],
    ...bounds,
    ...bounds.map(([major = 0, minor = 0, patch = 0]) => [major, minor, patch + 1]),
  ].sort((a, b) => (a[0] ?? 0) - (b[0] ?? 0) || (a[1] ?? 0) - (b[1] ?? 0) || (a[2] ?? 0) - (b[2] ?? 0));

  return candidates.map((version) => version.join('.')).find((version) => satisfiesNodeRange(version, range));
}
