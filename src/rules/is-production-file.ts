/**
 * `*.spec.ts`, `*.db-spec.ts`, `*.e2e-spec.ts`, `*.test.ts` и составные
 * `*.redis.spec.ts` — с любым расширением исходника TypeScript (`.ts`, `.tsx`,
 * `.mts`, `.cts`): `Button.spec.tsx` до 0.5.0 считался рабочим кодом.
 */
const SPEC_SUFFIX = /\.(?:spec|db-spec|e2e-spec|test)\.(?:ts|tsx|mts|cts)$/;

/** Рабочий код: не спека. */
export const isProductionFile = (file: string): boolean => !SPEC_SUFFIX.test(file);

/** Спека любого вида. */
export const isSpecFile = (file: string): boolean => SPEC_SUFFIX.test(file);
