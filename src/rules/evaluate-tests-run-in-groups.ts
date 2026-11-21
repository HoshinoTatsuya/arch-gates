import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { orderedVerdicts } from '../ratchet/ordered-verdicts';
import { findProgramCalls } from '../shell/find-program-calls';
import { programNameOf } from '../shell/program-name-of';
import { staticWordText } from '../shell/static-word-text';
import type { ProgramCall } from '../shell/types/program-call.type';
import type { ArchConfig } from '../types/arch-config.type';
import type { GateResult } from '../types/gate-result.type';
import { configArgOf } from './jest-invocation/config-arg-of';
import { dirOf } from './jest-invocation/dir-of';
import { JEST_INVOCATION } from './jest-invocation/jest-invocation.constant';
import { listTestFiles } from './jest-invocation/list-test-files';
import { maxWorkersOfScript } from './jest-invocation/max-workers-of-script';
import { parseJestArgs } from './jest-invocation/parse-jest-args';
import { patternNarrows } from './jest-invocation/pattern-narrows';
import { readJestCliOptions } from './jest-invocation/read-jest-cli-options';
import { workersOf } from './jest-invocation/workers-of';

/**
 * Тесты только группами: каждый вызов jest в `scripts` каждого указанного
 * package.json и в каждом файле хуков идёт через `jest-groups`, либо это
 * точечный прогон, у которого воркеров не больше предела (флагом или, без
 * флага, ограниченной конфигурацией). Конфигурация jest проекта
 * задаёт `maxWorkers` не выше предела: без него jest берёт число ядер и любой
 * запуск мимо скриптов кладёт машину.
 *
 * Вызов ищется по ДЕРЕВУ разбора скрипта (`findProgramCalls`): jest и
 * jest-groups — только в позиции программы (после присваиваний, `env`, `npx`,
 * `pnpm exec`, `node <путь к jest>`…), в подоболочках, `$(…)`, `sh -c '…'`.
 * Скрипт, который не разобран, и команда, чья программа — подстановка (`$J`),
 * — нарушение «не разобрано», а не «jest нет».
 *
 * Аргументы jest читаются таблицей ключей jest ПРОЕКТА (`readJestCliOptions`):
 * kebab-case, `-w16`, `--bail 1` (позиционное `1`), неизвестный ключ — «не
 * разобрано». Прогон точечный, только если шаблон выборки сужает его по
 * ЗНАЧЕНИЮ (`patternNarrows`): `""`, `$F`, `.`, `1`, шаблон, которому отвечает
 * каждый тест, — полный набор; `-t` выборку не сужает.
 */
export function evaluateTestsRunInGroups(
  config: ArchConfig,
  options: {
    /** Файлы хуков и локальных CI-скриптов от корня (`check.sh`, `.husky/pre-commit`). Отсутствующий — нарушение. */
    readonly hooks: readonly string[];
    /** package.json, чьи scripts судятся. По умолчанию — корневой. */
    readonly manifests?: readonly string[];
    readonly maxWorkers?: number;
    /** Предел тестов в группе для `JEST_GROUP_MAX_TESTS` (по умолчанию 300 — предел раннера). */
    readonly maxGroupTests?: number;
    /**
     * Прямой полный прогон, допущенный по месту (`package.json › scripts.test:cov`)
     * с причиной: покрытие между группами не сливается. Предел воркеров остаётся.
     */
    readonly allowFullRun?: Readonly<Record<string, string>>;
  },
): GateResult & { readonly grouped: number; readonly jestCli: 'project' | 'snapshot' } {
  const maxWorkers = options.maxWorkers ?? 2;
  const maxGroupTests = options.maxGroupTests ?? 300;
  const violations: string[] = [];
  const allowFullRun = options.allowFullRun ?? {};
  const usedAllowances = new Set<string>();
  const jestCli = readJestCliOptions(config.root);
  let testFiles: readonly string[] | undefined;
  const testFilesOf = (): readonly string[] => {
    testFiles ??= listTestFiles(config.root, config.excludeDirs ?? []);
    return testFiles;
  };
  let found = 0;
  let grouped = 0;

  /**
   * JSON проекта (package.json, jest.config.json). Не разобран — нарушение
   * «не разобран» (один раз на файл), а не исключение, роняющее гейт целиком,
   * и не пустой объект, который сошёл бы за «потолка нет» или «скриптов нет».
   */
  const unparsed = new Set<string>();
  const parseJsonOf = (file: string, text: string): { readonly ok: boolean; readonly value: unknown } => {
    try {
      return { ok: true, value: JSON.parse(text) };
    } catch (error) {
      if (!unparsed.has(file)) {
        unparsed.add(file);
        violations.push(
          `${file}: JSON не разобран — ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      return { ok: false, value: undefined };
    }
  };
  const fieldOf = (value: unknown, field: string): unknown =>
    typeof value === 'object' && value !== null && field in value
      ? (value as Record<string, unknown>)[field]
      : undefined;
  /** Потолок — целое число не выше предела; строка `"2"` (JSON) тоже, `""`, `"50%"`, `null` — нет. */
  const isCap = (configured: unknown): boolean =>
    (typeof configured === 'number' || typeof configured === 'string') &&
    /^\d+$/.test(String(configured).trim()) &&
    Number(configured) <= maxWorkers;

  /** Потолок воркеров в файле конфигурации jest (JSON — полем, JS/TS — по AST). */
  const capOfFile = (file: string): { configured: unknown; capped: boolean } => {
    const text = readFileSync(join(config.root, file), 'utf8');
    const configured = file.endsWith('.json')
      ? fieldOf(parseJsonOf(file, text).value, 'maxWorkers')
      : maxWorkersOfScript(file, text);
    return { configured, capped: isCap(configured) };
  };

  /** Конфигурация jest рядом с package.json: где она и задан ли потолок воркеров не выше предела. */
  const jestConfigOf = (
    manifest: string,
  ): { where: string; configured: unknown; present: boolean; capped: boolean } => {
    const parsed = existsSync(join(config.root, manifest))
      ? (parseJsonOf(manifest, readFileSync(join(config.root, manifest), 'utf8')).value as
          | { jest?: { maxWorkers?: unknown } }
          | undefined)
      : {};
    const dir = dirOf(manifest);
    const configFile = JEST_INVOCATION.configs
      .map((name) => (dir === '' ? name : `${dir}/${name}`))
      .find((name) => existsSync(join(config.root, name)));
    const fromManifest = fieldOf(parsed?.jest, 'maxWorkers');
    const { configured, capped } =
      configFile === undefined
        ? { configured: fromManifest, capped: isCap(fromManifest) }
        : capOfFile(configFile);
    return {
      where: configFile ?? `${manifest} › jest`,
      configured,
      present: configFile !== undefined || parsed?.jest !== undefined,
      capped,
    };
  };

  /**
   * Вызов с `--config <файл>` берёт потолок из НАЗВАННОЙ конфигурации, а не из
   * корневой: `jest --config test/jest-db.json` без флага воркеров кладёт машину,
   * если в этом файле потолка нет, при любом корневом. Путь — от каталога, где
   * команда запускается. Нет файла — нарушение: «не нашёл» — не «ограничено».
   */
  const cappedFor = (
    where: string,
    cwd: string,
    named: string | null | undefined,
    fallback: boolean,
  ): boolean => {
    if (named === undefined) {
      return fallback;
    }
    if (named === null) {
      violations.push(`${where}: --config задан подстановкой — потолок воркеров не определён`);
      return false;
    }
    if (named.trim().startsWith('{')) {
      // Встроенная конфигурация, которая не разбирается, — нарушение по месту
      // вызова: jest её тоже не примет, но гейт отвечает за себя.
      const inline = parseJsonOf(`${where} › --config`, named);
      return inline.ok && isCap(fieldOf(inline.value, 'maxWorkers'));
    }
    // `join` сводит `./test/x.json` к `test/x.json` сам.
    const file = join(cwd, named);
    if (!existsSync(join(config.root, file))) {
      violations.push(`${where}: конфигурации jest ${named} нет`);
      return false;
    }
    return capOfFile(file).capped;
  };

  /** `jest-groups`: потолки раннера в окружении и воркеры jest после `--`. */
  const judgeGroups = (where: string, call: ProgramCall): void => {
    for (const [name, limit] of Object.entries(JEST_INVOCATION.groupEnv)) {
      const word = call.env[name];
      if (word === undefined) {
        continue;
      }
      const value = staticWordText(word);
      const ceiling = limit === 'workers' ? maxWorkers : maxGroupTests;
      if (value === null || !/^\d+$/.test(value) || Number(value) > ceiling) {
        violations.push(`${where}: ${name}=${word.raw} перед jest-groups — не целое число ≤${ceiling}`);
      }
    }
    const separator = call.args.findIndex((word) => staticWordText(word) === '--');
    const inner = separator === -1 ? [] : call.args.slice(separator + 1);
    const jestAt = inner.findIndex((word) => programNameOf(word) === 'jest');
    if (jestAt === -1) {
      return;
    }
    const workers = workersOf(parseJestArgs(inner.slice(jestAt + 1), jestCli.options));
    if (workers !== null && (Number.isNaN(workers) || workers > maxWorkers)) {
      violations.push(`${where}: jest-groups -- jest с воркерами выше ${maxWorkers}`);
    }
  };

  const judgeJest = (where: string, call: ProgramCall, cwd: string, configCapped: boolean): void => {
    const parsed = parseJestArgs(call.args, jestCli.options);
    const nonRunning = JEST_INVOCATION.nonRunningOptions.some((name) =>
      (parsed.values[name] ?? []).includes('true'),
    );
    if (nonRunning && parsed.problems.length === 0) {
      return;
    }
    found += 1;
    violations.push(...parsed.problems.map((problem) => `${where}: ${problem}`));
    // Аргументы, которые обёртка допишет при исполнении (`xargs jest`), из
    // текста не видны: выборку они не сужают.
    const patterns = [
      ...parsed.positional,
      ...JEST_INVOCATION.pathPatternOptions.flatMap((name) => parsed.values[name] ?? []),
    ];
    let narrowed = false;
    for (const pattern of patterns) {
      const verdict = patternNarrows(pattern, testFilesOf);
      if (verdict === 'invalid') {
        violations.push(`${where}: шаблон выборки jest «${pattern ?? ''}» — не регулярное выражение`);
      }
      narrowed ||= verdict === true;
    }
    const allowed = allowFullRun[where] !== undefined;
    if (allowed && !narrowed) {
      usedAllowances.add(where);
    }
    if (!allowed && !narrowed) {
      violations.push(`${where}: полный набор jest мимо jest-groups`);
    }
    // Без флага jest берёт maxWorkers из конфигурации: если она ограничена (это
    // проверяется отдельно), флаг не обязателен. Флаг выше предела — нарушение всегда.
    const capped = cappedFor(where, cwd, configArgOf(parsed), configCapped);
    const workers = workersOf(parsed);
    if ((workers === null && !capped) || Number.isNaN(workers) || (workers ?? 0) > maxWorkers) {
      violations.push(`${where}: jest без --maxWorkers≤${maxWorkers}`);
    }
  };

  const judgeText = (
    where: string,
    text: string,
    cwd: string,
    configCapped: boolean,
    hook: boolean,
  ): void => {
    const calls = findProgramCalls(text, ['jest', 'jest-groups']);
    if (!calls.ok) {
      violations.push(`${where}: скрипт не разобран — ${calls.reason}`);
      return;
    }
    for (const unresolved of calls.unresolved) {
      violations.push(
        `${where}${hook ? `:${unresolved.line}` : ''}: команда не разобрана — ${unresolved.reason} («${unresolved.text}»)`,
      );
    }
    for (const call of calls.calls) {
      if (call.program === 'jest-groups') {
        found += 1;
        grouped += 1;
        judgeGroups(where, call);
      } else {
        judgeJest(where, call, cwd, configCapped);
      }
    }
  };

  for (const manifest of options.manifests ?? ['package.json']) {
    const path = join(config.root, manifest);
    if (!existsSync(path)) {
      violations.push(`${manifest}: файла нет`);
      continue;
    }
    const manifestJson = parseJsonOf(manifest, readFileSync(path, 'utf8'));
    if (!manifestJson.ok) {
      continue;
    }
    const scripts = fieldOf(manifestJson.value, 'scripts');
    const jestConfig = jestConfigOf(manifest);
    for (const [name, script] of Object.entries(
      typeof scripts === 'object' && scripts !== null ? scripts : {},
    )) {
      if (typeof script !== 'string') {
        violations.push(`${manifest} › scripts.${name}: не строка`);
        continue;
      }
      judgeText(`${manifest} › scripts.${name}`, script, dirOf(manifest), jestConfig.capped, false);
    }
    if (jestConfig.present && !jestConfig.capped) {
      violations.push(
        `${jestConfig.where}: maxWorkers не задан числом ≤${maxWorkers} (${String(jestConfig.configured ?? 'нет')})`,
      );
    }
  }

  for (const hook of options.hooks) {
    const path = join(config.root, hook);
    if (!existsSync(path)) {
      violations.push(`${hook}: файла нет`);
      continue;
    }
    // Хук зовёт jest из корня: действует корневая конфигурация.
    judgeText(hook, readFileSync(path, 'utf8'), '', jestConfigOf('package.json').capped, true);
  }

  return {
    sampleSize: found,
    grouped,
    jestCli: jestCli.source,
    violations,
    stale: Object.keys(allowFullRun).filter((where) => !usedAllowances.has(where)),
    // Причина не строкой (опечатка в JSON) — необъяснённая, а не TypeError.
    unexplained: orderedVerdicts(allowFullRun, 30),
  };
}
