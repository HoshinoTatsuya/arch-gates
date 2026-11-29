/**
 * `*.spec.ts`, `*.db-spec.ts`, `*.e2e-spec.ts`, `*.test.ts` and compound
 * `*.redis.spec.ts` — with any TypeScript source extension (`.ts`, `.tsx`,
 * `.mts`, `.cts`): before 0.5.0 `Button.spec.tsx` counted as production code.
 */
const SPEC_SUFFIX = /\.(?:spec|db-spec|e2e-spec|test)\.(?:ts|tsx|mts|cts)$/;

/** Production code: not a spec. */
export const isProductionFile = (file: string): boolean => !SPEC_SUFFIX.test(file);

/** A spec of any kind. */
export const isSpecFile = (file: string): boolean => SPEC_SUFFIX.test(file);
