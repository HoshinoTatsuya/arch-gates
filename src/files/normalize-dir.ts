/**
 * A directory from the root in one form: without a leading `./`, without a trailing `/`, with
 * `/` (`./src/package/` → `src/package`, `src\\gen` → `src/gen`). One helper
 * for all gates: `excludeDirs` was normalized in the empty-directory walk and was not
 * normalized in the source sample, so `./src/package` was excluded in one
 * gate and judged in another.
 */
export const normalizeDir = (dir: string): string =>
  dir
    .replaceAll('\\', '/')
    .replace(/^(?:\.\/)+/, '')
    .replace(/\/+$/, '');
