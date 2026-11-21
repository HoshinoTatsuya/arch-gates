import { createProgram } from '../ast/create-program';
import { findHandBuiltErrors } from '../ast/find-hand-built-errors';
import { listSourceFiles } from '../files/list-source-files';
import { toPosixRelative } from '../files/to-posix-relative';
import { judgeReasons } from '../ratchet/judge-reasons';
import type { ArchConfig } from '../types/arch-config.type';
import type { GateResult } from '../types/gate-result.type';
import type { SiteAllowlist } from '../types/site-allowlist.type';
import { isProductionFile } from './is-production-file';

const TESTING_DIR = /(^|\/)testing\//;

/** Рабочий код, судимый по умолчанию: не спека и не тестовая обвязка `testing/`. */
export const isJudgedProductionFile = (file: string): boolean =>
  isProductionFile(file) && !TESTING_DIR.test(file);

/**
 * Ошибка, построенная руками, в рабочем коде — только по допущению с причиной.
 * Отказ маршрута клиент обязан получить ошибкой словаря со своим кодом:
 * `new Error(…)` на пути маршрута фильтр отдаёт 500 без текста, и ожидаемый
 * отказ становится «сервис сломан». Допущение объясняет, почему эта ошибка
 * НЕ доходит до провода (фон, тик лидера, страховка инварианта).
 */
export function evaluateHandBuiltErrors(
  config: ArchConfig,
  rawAllowlist: SiteAllowlist,
  options: {
    readonly include?: (file: string) => boolean;
    readonly tsconfig?: string;
    /** Короткая причина — не причина: «фон» не объясняет, почему ошибка не на проводе. */
    readonly minReasonLength?: number;
  } = {},
): GateResult & {
  readonly found: number;
  /** Судимые файлы, которых программа сборки не видит: их гейт не проверял. */
  readonly outsideProgram: readonly string[];
  readonly actual: ReadonlyMap<string, ReadonlyMap<string, number>>;
} {
  const include = options.include ?? isJudgedProductionFile;
  const minReason = options.minReasonLength ?? 30;
  // JSON допущений приходит снаружи: запись не той формы (`null`, без `sites`,
  // счётчик не числом) — необъяснённая, а не TypeError посреди сверки.
  const malformed = new Set<string>();
  const allowlist: Record<string, { reason: string; sites: Record<string, number> }> = {};
  for (const [file, entry] of Object.entries(rawAllowlist as Readonly<Record<string, unknown>>)) {
    const record = typeof entry === 'object' && entry !== null && !Array.isArray(entry) ? entry : null;
    const rawSites = (record as { sites?: unknown } | null)?.sites;
    const sitesOk = typeof rawSites === 'object' && rawSites !== null && !Array.isArray(rawSites);
    const sites: Record<string, number> = {};
    for (const [site, count] of Object.entries(sitesOk ? (rawSites as Record<string, unknown>) : {})) {
      if (Number.isSafeInteger(count) && (count as number) > 0) {
        sites[site] = count as number;
      } else {
        malformed.add(file);
      }
    }
    if (record === null || !sitesOk) {
      malformed.add(file);
    }
    const reason = (record as { reason?: unknown } | null)?.reason;
    allowlist[file] = { reason: typeof reason === 'string' ? reason : '', sites };
  }
  const production = new Set(listSourceFiles(config).filter(include));
  const program = createProgram(config, options.tsconfig);
  const judged = program
    .getSourceFiles()
    .filter((sourceFile) => production.has(toPosixRelative(config.root, sourceFile.fileName)));
  const actual = findHandBuiltErrors(program, config.root, judged);
  const inProgram = new Set(judged.map((sourceFile) => toPosixRelative(config.root, sourceFile.fileName)));

  const violations = [...actual].flatMap(([file, sites]) =>
    [...sites]
      .filter(([site, count]) => (allowlist[file]?.sites[site] ?? 0) < count)
      .map(([site, count]) => `${file} › ${site}: ${count}, допущено ${allowlist[file]?.sites[site] ?? 0}`),
  );
  const stale = Object.entries(allowlist).flatMap(([file, { sites }]) =>
    Object.entries(sites)
      .filter(([site, count]) => (actual.get(file)?.get(site) ?? 0) < count)
      .map(
        ([site, count]) =>
          `${file} › ${site}: допущено ${count}, фактически ${actual.get(file)?.get(site) ?? 0}`,
      ),
  );
  const verdicts = judgeReasons(
    Object.entries(allowlist).map(([file, { reason }]) => [file, reason] as const),
    minReason,
  );
  const unexplained = Object.keys(allowlist).flatMap((file) =>
    malformed.has(file) ? [file] : (verdicts.get(file) ?? []),
  );

  return {
    sampleSize: inProgram.size,
    // Файл вне программы сборки не судится вовсе — «не смог проверить», а не «чисто».
    outsideProgram: [...production].filter((file) => !inProgram.has(file)),
    found: [...actual.values()].reduce(
      (sum, sites) => sum + [...sites.values()].reduce((a, b) => a + b, 0),
      0,
    ),
    violations,
    stale,
    unexplained,
    actual,
  };
}
