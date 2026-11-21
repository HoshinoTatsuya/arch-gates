import { resolve } from 'node:path';

import { describe, expect, it } from '@jest/globals';
import { deepFreeze } from '../deep-freeze';
import { evaluateBlockingMigrations } from '../migrations/evaluate-blocking-migrations';
import { evaluateDestructiveMigrations } from '../migrations/evaluate-destructive-migrations';
import { isUpdateRequested } from '../ratchet/is-update-requested';
import { lowerReasonedAllowlist } from '../ratchet/lower-reasoned-allowlist';
import { lowerSiteAllowlist } from '../ratchet/lower-site-allowlist';
import { normalizeAllowlist } from '../ratchet/normalize-allowlist';
import { readJsonFile } from '../ratchet/read-json-file';
import { writeRatchetFile } from '../ratchet/write-ratchet-file';
import type { GATE_CONTROLS } from '../self-check/gate-controls.constant';
import type { ArchConfig } from '../types/arch-config.type';
import type { ConstantRelation } from '../types/constant-relation.type';
import type { GateResult } from '../types/gate-result.type';
import type { PodRequirement } from '../types/pod-requirement.type';
import type { SiteAllowlist } from '../types/site-allowlist.type';
import { checkHandBuiltErrorControl, HAND_BUILT_ERROR_CONTROL_SITES } from './check-hand-built-error-control';
import { evaluateAlertRules } from './evaluate-alert-rules';
import { evaluateConstantRelations } from './evaluate-constant-relations';
import { evaluateEmptyDirectories } from './evaluate-empty-directories';
import { evaluateEnvInArtifacts } from './evaluate-env-in-artifacts';
import { evaluateHandBuiltErrors } from './evaluate-hand-built-errors';
import { evaluateOneDeclarationPerFile } from './evaluate-one-declaration-per-file';
import { evaluateOrphanSnapshots } from './evaluate-orphan-snapshots';
import { evaluatePodRequirements } from './evaluate-pod-requirements';
import { evaluateSessionSettings } from './evaluate-session-settings';
import { evaluateTestsRunInGroups } from './evaluate-tests-run-in-groups';
import { evaluateTypeCheckSuppressions } from './evaluate-type-check-suppressions';
import { evaluateWallClockInSpecs } from './evaluate-wall-clock-in-specs';
import { type NodeVersionFloorOptions, readNodeVersionFloor } from './read-node-version-floor';
import { registerGateControl } from './register-gate-control';

type RawAllowlist = Record<string, number | { count: number; reason: string }>;

interface AllowlistedRuleOptions {
  /** Путь allowlist относительно корня. Файла нет — отказ, а не пустой список. */
  readonly allowlist: string;
  /**
   * Замороженная база числовых записей (`{файл: число}`, путь от корня) — для
   * allowlist прежнего формата: числовая запись без причины допускается только
   * из базы и не выше её числа. Без базы каждая числовая запись — необъяснённая.
   * `ARCH_UPDATE=1` понижает и базу.
   */
  readonly legacyBaseline?: string;
  /** Наименьшая длина причины записи (по умолчанию 30). */
  readonly minReasonLength?: number;
  /** Нижняя граница выборки: «нарушений ноль» на пустой выборке неотличимо от исправного дерева. */
  readonly minSample: number;
  /** Какие файлы судить (по умолчанию — рабочий код или спеки, по правилу). */
  readonly include?: (file: string) => boolean;
}

/**
 * Общая форма гейта с allowlist: выборка не выродилась, вне допущений чисто,
 * устаревших и необъяснённых записей нет. `ARCH_UPDATE=1` только ПОНИЖАЕТ
 * допущения до факта — нового нарушителя команда не внесёт (это правка файла
 * руками, видимая в диффе).
 */
const allowlistedGate = (
  title: string,
  config: ArchConfig,
  options: AllowlistedRuleOptions,
  evaluate: (allowlist: ReturnType<typeof normalizeAllowlist>) => GateResult & {
    readonly actual: Readonly<Record<string, number>>;
  },
  legacyNumbers: boolean,
  control?: {
    readonly name: keyof typeof GATE_CONTROLS;
    readonly judge: (config: ArchConfig) => readonly string[];
  },
): void => {
  describe(title, () => {
    if (control !== undefined) {
      registerGateControl(control.name, control.judge);
    }
    const raw = readJsonFile<RawAllowlist>(config, options.allowlist);
    const baseline =
      options.legacyBaseline === undefined
        ? {}
        : readJsonFile<Record<string, number>>(config, options.legacyBaseline);
    const allowlist = normalizeAllowlist(raw, legacyNumbers ? baseline : {});
    const result = evaluate(allowlist);

    if (isUpdateRequested()) {
      const lowered = lowerReasonedAllowlist(allowlist, result.actual);
      const keepNumbers = legacyNumbers && Object.values(raw).every((entry) => typeof entry === 'number');
      writeRatchetFile(
        config,
        options.allowlist,
        keepNumbers
          ? Object.fromEntries(Object.entries(lowered).map(([file, entry]) => [file, entry.count]))
          : lowered,
      );
      if (options.legacyBaseline !== undefined) {
        // База только вниз: запись, которой в allowlist больше нет, уходит.
        writeRatchetFile(
          config,
          options.legacyBaseline,
          Object.fromEntries(
            Object.entries(baseline)
              .map(([file, count]): [string, number] => [file, Math.min(count, lowered[file]?.count ?? 0)])
              .filter(([, count]) => count > 0),
          ),
        );
      }
    }

    it('выборка не выродилась', () => {
      expect(result.sampleSize).toBeGreaterThan(options.minSample);
    });

    it('вне списка допущений нарушений нет', () => {
      expect(result.violations).toEqual([]);
    });

    it('список допущений не содержит устаревших записей', () => {
      expect(result.stale).toEqual([]);
    });

    it('у каждого допущения названа причина', () => {
      expect(result.unexplained).toEqual([]);
    });
  });
};

/**
 * Фабрики гейтов: каждая регистрирует describe/it в спеке проекта. Логика —
 * в функциях `evaluate*` (их можно звать и без jest).
 */
export const rules = {
  /**
   * Один файл — одна сущность (рабочий код). Allowlist — `{файл: {count,
   * reason}}`; прежний `{файл: число}` — только из замороженной базы
   * `legacyBaseline`.
   */
  oneDeclarationPerFile(config: ArchConfig, options: AllowlistedRuleOptions): void {
    allowlistedGate(
      'архитектура: один файл — одна сущность',
      config,
      options,
      (allowlist) =>
        evaluateOneDeclarationPerFile(config, allowlist, options.include, options.minReasonLength),
      true,
      {
        name: 'oneDeclarationPerFile',
        judge: (control) => evaluateOneDeclarationPerFile(control, {}).violations,
      },
    );
  },

  /** Спеки не меряют длительность реальными часами. Allowlist — `{файл: {count, reason}}`. */
  specsDoNotTimeWithWallClock(config: ArchConfig, options: AllowlistedRuleOptions): void {
    allowlistedGate(
      'архитектура: спеки не меряют длительность реальными часами',
      config,
      options,
      (allowlist) => evaluateWallClockInSpecs(config, allowlist, options.include, options.minReasonLength),
      false,
      {
        name: 'specsDoNotTimeWithWallClock',
        judge: (control) => evaluateWallClockInSpecs(control, {}).violations,
      },
    );
  },

  /**
   * Под каталогами исходников нет пустых каталогов. `respectExcludeDirs` —
   * не обходить и `ArchConfig.excludeDirs` (по умолчанию выключено: прежний
   * ответ).
   */
  noEmptyDirectories(
    config: ArchConfig,
    options: { readonly minVisited: number; readonly respectExcludeDirs?: boolean },
  ): void {
    describe('архитектура: пустых каталогов в исходниках нет', () => {
      const { visited, violations } = evaluateEmptyDirectories(config, options);
      registerGateControl('noEmptyDirectories', (control) => evaluateEmptyDirectories(control).violations);

      it('выборка не выродилась: дерево пройдено', () => {
        expect(visited).toBeGreaterThan(options.minVisited);
      });

      it('нет ни одного пустого каталога', () => {
        expect(violations).toEqual([]);
      });
    });
  },

  /**
   * Проверку типов не выключают директивой. `tsconfigs` — `{конфиг: минимум
   * файлов}`: каждая конфигурация, которой гоняется typecheck, и нижняя граница
   * её выборки. `mustInclude` — пути, которые выборка обязана видеть (спеки,
   * скрипты, обвязка тестов).
   */
  typeCheckNotSuppressed(
    config: ArchConfig,
    options: {
      readonly tsconfigs: Readonly<Record<string, number>>;
      readonly mustInclude?: readonly string[];
      readonly exclude?: (file: string) => boolean;
      /** Исходники вне всех tsconfig, допущенные с причиной: `{путь или каталог: причина}`. */
      readonly allowUnchecked?: Readonly<Record<string, string>>;
      readonly minReasonLength?: number;
    },
  ): void {
    describe('архитектура: проверку типов не выключают директивой', () => {
      const { filesByConfig, violations, uncovered, stale, unexplained } = evaluateTypeCheckSuppressions(
        config,
        Object.keys(options.tsconfigs),
        options.exclude,
        {
          ...(options.allowUnchecked === undefined ? {} : { allowUnchecked: options.allowUnchecked }),
          ...(options.minReasonLength === undefined ? {} : { minReasonLength: options.minReasonLength }),
        },
      );

      registerGateControl('typeCheckNotSuppressed', (control) => {
        const result = evaluateTypeCheckSuppressions(control, ['tsconfig.json']);
        return [...result.violations, ...result.uncovered];
      });

      it('каждый исходник проверяется хоть одним tsconfig: exclude — тоже подавление', () => {
        expect(uncovered).toEqual([]);
      });

      it('допущения непроверяемых исходников не устарели и объяснены', () => {
        expect({ stale, unexplained }).toEqual({ stale: [], unexplained: [] });
      });

      it('выборка — файлы каждого прогона проверки типов', () => {
        for (const [tsconfig, minimum] of Object.entries(options.tsconfigs)) {
          const files = filesByConfig[tsconfig]?.length ?? 0;
          expect({ tsconfig, files, enough: files > minimum }).toEqual({ tsconfig, files, enough: true });
        }
        const all = new Set(Object.values(filesByConfig).flat());
        for (const path of options.mustInclude ?? []) {
          expect({ path, sampled: all.has(path) }).toEqual({ path, sampled: true });
        }
      });

      it('ни в одном проверяемом файле нет директив подавления ts-nocheck и ts-ignore', () => {
        expect(violations).toEqual([]);
      });
    });
  },

  /**
   * Ошибка, построенная руками (`Error` и потомки, по типам компилятора), в
   * рабочем коде — только по допущению с причиной, ПО МЕСТАМ (`Класс.метод`).
   * Allowlist — `{файл: {reason, sites: {место: число}}}`. Контрольный пример
   * всех форм прогоняется через ту же сборку под `controlPath` (в памяти).
   */
  handBuiltErrorsOffWire(
    config: ArchConfig,
    options: AllowlistedRuleOptions & {
      readonly tsconfig?: string;
      readonly minReasonLength?: number;
      /** Путь контрольного примера от корня (файл живёт в памяти, на диск не пишется). */
      readonly controlPath?: string;
    },
  ): void {
    describe('архитектура: построенная руками ошибка — только по допущению с причиной', () => {
      const allowlist = readJsonFile<SiteAllowlist>(config, options.allowlist);
      const result = evaluateHandBuiltErrors(config, allowlist, options);

      if (isUpdateRequested()) {
        writeRatchetFile(config, options.allowlist, lowerSiteAllowlist(allowlist, result.actual));
      }

      it('контрольный пример: каждая форма найдена той же сборкой, разрешённые — нет', () => {
        const controlPath =
          options.controlPath ??
          `${config.sourceRoots?.[0] ?? 'src'}/arch-gates-control/hand-built-errors.ts`;
        const control = checkHandBuiltErrorControl(config, controlPath, options.tsconfig);
        expect(control.diagnostics).toEqual([]);
        expect(control.sites).toEqual(HAND_BUILT_ERROR_CONTROL_SITES);
      });

      it('выборка не выродилась', () => {
        expect(result.sampleSize).toBeGreaterThan(options.minSample);
      });

      it('каждый судимый файл виден программе сборки', () => {
        expect(result.outsideProgram).toEqual([]);
      });

      it('вне списка допущений нарушений нет', () => {
        expect(result.violations).toEqual([]);
      });

      it('список допущений не содержит устаревших записей', () => {
        expect(result.stale).toEqual([]);
      });

      it('у каждого допущения названа причина', () => {
        expect(result.unexplained).toEqual([]);
      });
    });
  },

  /**
   * Node не ниже пола (по умолчанию 24) во всех закреплениях: Dockerfile (FROM,
   * ARG, nodesource), compose, GitLab CI, `.nvmrc`/`.node-version`/
   * `.tool-versions`, `engines.node`, `devEngines.runtime`, `@types/node`;
   * установка с несовместимым Node — отказ. `minPins` — нижняя граница числа
   * найденных закреплений.
   */
  /**
   * Node не ниже пола во всех закреплениях — полный разбор `readNodeVersionFloor`
   * (стадии Dockerfile, джобы и include CI, compose, engines и devEngines,
   * `@types/node` с lock-файлом, файлы версий, engineStrict). До 0.4 правило
   * шло через упрощённый `evaluateNodeVersionFloor`, который `@types/node`
   * по lock-файлу не смотрел: у потребителя он пропускал типы Node 25 при
   * поле 24 (внешний аудит 13.11.2026). Каталоги `excludeDirs`
   * конфигурации не судятся (vendored-клиент — своя политика).
   */
  nodeVersionFloor(
    config: ArchConfig,
    options: Omit<NodeVersionFloorOptions, 'skipDirs'> & { readonly minPins: number },
  ): void {
    describe(`архитектура: Node не ниже ${options.floor ?? 24} во всех закреплениях`, () => {
      const report = readNodeVersionFloor(config, { ...options, skipDirs: config.excludeDirs ?? [] });

      it('выборка не выродилась: закрепления найдены', () => {
        expect(report.pinFiles.length).toBeGreaterThan(options.minPins);
      });

      it.each(Object.keys(report.violations) as (keyof typeof report.violations)[])(
        '%s: каждое закрепление не ниже пола, несовместимый Node — отказ установки',
        (kind) => {
          expect(report.violations[kind]).toEqual([]);
        },
      );
    });
  },

  /**
   * Тесты только группами: каждый вызов jest в scripts и хуках — через
   * `jest-groups` или точечный с `--maxWorkers≤2`; конфигурация jest задаёт
   * `maxWorkers≤2`. `minCalls` — нижняя граница найденных вызовов jest.
   */
  testsRunInGroups(
    config: ArchConfig,
    options: Parameters<typeof evaluateTestsRunInGroups>[1] & { readonly minCalls: number },
  ): void {
    describe('архитектура: тесты запускаются только группами', () => {
      const result = evaluateTestsRunInGroups(config, options);
      registerGateControl(
        'testsRunInGroups',
        (control) => evaluateTestsRunInGroups(control, { hooks: [] }).violations,
      );

      it('выборка не выродилась: вызовы jest найдены, и хоть один — через jest-groups', () => {
        expect(result.sampleSize).toBeGreaterThan(options.minCalls);
        expect(result.grouped).toBeGreaterThan(0);
      });

      it('полный набор — только через jest-groups, воркеров не больше предела', () => {
        expect(result.violations).toEqual([]);
      });

      it('допущения прямого полного прогона не устарели и объяснены', () => {
        expect({ stale: result.stale, unexplained: result.unexplained }).toEqual({
          stale: [],
          unexplained: [],
        });
      });
    });
  },

  /**
   * Разрушающий DDL в миграциях drizzle — только с записью в allowlist и
   * причиной (`evaluateDestructiveMigrations`). Пути — от корня (абсолютный
   * тоже принимается). Allowlist — `[{migration, operation, objects, reason}]`;
   * файла нет — отказ набора, а не пустой список. Пороги выборки — строго
   * больше (как `minSample`): `minMigrations`, `minStatements` и, у проекта,
   * где находки есть, `minFindings`. `ARCH_UPDATE=1` этот allowlist не
   * понижает: устаревшую запись убирают руками, вместе с причиной.
   */
  destructiveMigrations(
    config: ArchConfig,
    options: {
      readonly migrationsFolder: string;
      readonly allowlist: string;
      readonly drizzleFrom?: string;
      readonly minReasonLength?: number;
      readonly minMigrations: number;
      readonly minStatements: number;
      readonly minFindings?: number;
    },
  ): void {
    describe('архитектура: разрушающий DDL в миграциях — только с причиной', () => {
      const report = evaluateDestructiveMigrations({
        migrationsFolder: resolve(config.root, options.migrationsFolder),
        allowlist: readJsonFile<unknown>(config, options.allowlist),
        allowlistPath: options.allowlist,
        ...(options.drizzleFrom === undefined
          ? {}
          : { drizzleFrom: resolve(config.root, options.drizzleFrom) }),
        ...(options.minReasonLength === undefined ? {} : { minReasonLength: options.minReasonLength }),
      });

      it('миграции прочитаны мигратором, выборка не выродилась', () => {
        expect(report.readFailure).toBeNull();
        expect(report.migrations.length).toBeGreaterThan(options.minMigrations);
        expect(report.statementCount).toBeGreaterThan(options.minStatements);
        expect(report.findings.length).toBeGreaterThan(options.minFindings ?? -1);
      });

      it('каждый оператор миграций классифицирован', () => {
        expect(report.unclassified).toEqual([]);
      });

      it('операция, требующая причины, записана в allowlist', () => {
        expect(report.missing).toEqual([]);
      });

      it('в allowlist нет устаревших и повторных записей', () => {
        expect({ stale: report.stale, repeated: report.repeated }).toEqual({ stale: [], repeated: [] });
      });

      it('каждая запись: миграция из журнала, известная операция, объекты и причина', () => {
        expect(report.invalid).toEqual([]);
      });
    });
  },

  /**
   * Блокирующий DDL в миграциях drizzle (`evaluateBlockingMigrations`) — только
   * с записью и причиной. Форма записей и проверок — как у `destructiveMigrations`.
   */
  blockingMigrations(
    config: ArchConfig,
    options: {
      readonly migrationsFolder: string;
      readonly allowlist: string;
      readonly drizzleFrom?: string;
      readonly minReasonLength?: number;
      readonly minMigrations: number;
      readonly minStatements: number;
    },
  ): void {
    describe('архитектура: блокирующий DDL в миграциях — только с причиной', () => {
      const report = evaluateBlockingMigrations({
        migrationsFolder: resolve(config.root, options.migrationsFolder),
        allowlist: readJsonFile<unknown>(config, options.allowlist),
        allowlistPath: options.allowlist,
        ...(options.drizzleFrom === undefined
          ? {}
          : { drizzleFrom: resolve(config.root, options.drizzleFrom) }),
        ...(options.minReasonLength === undefined ? {} : { minReasonLength: options.minReasonLength }),
      });

      it('миграции прочитаны мигратором, выборка не выродилась', () => {
        expect(report.readFailure).toBeNull();
        expect(report.migrations.length).toBeGreaterThan(options.minMigrations);
        expect(report.statementCount).toBeGreaterThan(options.minStatements);
      });

      it('каждый оператор разобран', () => {
        expect(report.unclassified).toEqual([]);
      });

      it('блокирующая операция записана в allowlist с причиной', () => {
        expect(report.missing).toEqual([]);
      });

      it('в allowlist нет устаревших, повторных и записей не той формы', () => {
        expect({ stale: report.stale, repeated: report.repeated, invalid: report.invalid }).toEqual({
          stale: [],
          repeated: [],
          invalid: [],
        });
      });
    });
  },

  /**
   * Сессионный `SET` без `LOCAL` и `set_config(…, false)` в рабочем коде —
   * под пулером значение уезжает соседнему клиенту. Allowlist —
   * `{файл: {count, reason}}`.
   */
  sessionSettingsUnderPooler(config: ArchConfig, options: AllowlistedRuleOptions): void {
    allowlistedGate(
      'архитектура: настройки сеанса — только SET LOCAL',
      config,
      options,
      (allowlist) => evaluateSessionSettings(config, allowlist, options.include, options.minReasonLength),
      false,
      {
        name: 'sessionSettingsUnderPooler',
        judge: (control) => evaluateSessionSettings(control, {}).violations,
      },
    );
  },

  /** Снимков jest без спеки рядом нет: `jest --ci` падает на них при зелёных тестах. */
  orphanSnapshots(config: ArchConfig, options: { readonly minSnapshots: number }): void {
    describe('архитектура: у каждого снимка jest есть спека', () => {
      const result = evaluateOrphanSnapshots(config);
      registerGateControl('orphanSnapshots', (control) => evaluateOrphanSnapshots(control).violations);

      it('выборка не выродилась: снимки найдены', () => {
        expect(result.snapshots).toBeGreaterThan(options.minSnapshots);
      });

      it('осиротевших снимков нет', () => {
        expect(result.violations).toEqual([]);
      });
    });
  },

  /** Соотношения констант из разных модулей: больше и (с `maxRatio`) не намного больше. */
  constantRelations(config: ArchConfig, options: { readonly relations: readonly ConstantRelation[] }): void {
    describe('архитектура: соотношения констант из разных модулей', () => {
      const result = evaluateConstantRelations(config, options.relations);
      registerGateControl(
        'constantRelations',
        (control) =>
          evaluateConstantRelations(control, [
            {
              name: 'контроль',
              greater: { file: 'src/lock.ts', name: 'LOCK_MS' },
              lesser: { file: 'src/task.ts', name: 'TASK_MS' },
              maxRatio: 2,
            },
          ]).violations,
      );

      it('выборка не выродилась: каждое соотношение вычислено', () => {
        expect(options.relations.length).toBeGreaterThan(0);
        expect(result.checked).toBe(options.relations.length);
      });

      it('каждое соотношение выполнено', () => {
        expect(result.violations).toEqual([]);
      });
    });
  },

  /**
   * Правила алертинга: каждая метрика кода покрыта правилом или записана
   * «только наблюдение» с причиной; синтаксис — `promtool check rules`.
   * promtool не найден — проверка синтаксиса КРАСНАЯ с причиной «не проверено».
   */
  alertRules(
    config: ArchConfig,
    options: Parameters<typeof evaluateAlertRules>[1] & {
      readonly minMetrics: number;
      readonly minRules: number;
    },
  ): void {
    describe('архитектура: правила алертинга покрывают метрики и разбираются promtool', () => {
      const result = evaluateAlertRules(config, options);
      registerGateControl('alertRules', (control) => {
        const verdict = evaluateAlertRules(control, {
          rulesFiles: ['rules.yml'],
          loadYaml: options.loadYaml,
          promtool: [process.execPath, '-e', ''],
        });
        return [...verdict.uncovered, ...verdict.problems];
      });

      it('выборка не выродилась: метрики и правила найдены', () => {
        expect(result.metrics.length).toBeGreaterThan(options.minMetrics);
        expect(result.rules).toBeGreaterThan(options.minRules);
      });

      it('каждая метрика покрыта правилом или записана «только наблюдение»', () => {
        expect({ uncovered: result.uncovered, problems: result.problems }).toEqual({
          uncovered: [],
          problems: [],
        });
      });

      it('записи «только наблюдение» не устарели и объяснены', () => {
        expect({ stale: result.stale, unexplained: result.unexplained }).toEqual({
          stale: [],
          unexplained: [],
        });
      });

      it('синтаксис правил: promtool check rules', () => {
        expect({ syntax: result.syntax, output: result.syntax === 'ok' ? '' : result.syntaxOutput }).toEqual({
          syntax: 'ok',
          output: '',
        });
      });
    });
  },

  /** Обязательная переменная окружения (из валидатора) задана в каждом артефакте поставки. */
  envInArtifacts(config: ArchConfig, options: Parameters<typeof evaluateEnvInArtifacts>[1]): void {
    describe('архитектура: обязательные переменные окружения — в каждом артефакте поставки', () => {
      const result = evaluateEnvInArtifacts(config, options);
      registerGateControl(
        'envInArtifacts',
        (control) =>
          evaluateEnvInArtifacts(control, {
            validator: { file: 'src/env.ts', symbol: 'REQUIRED' },
            artifacts: ['.env.example'],
            loadYaml: options.loadYaml,
          }).violations,
      );

      it('выборка не выродилась: переменные прочитаны из валидатора, артефакты названы', () => {
        expect(result.required.length).toBeGreaterThan(0);
        expect(result.artifacts).toBeGreaterThan(0);
      });

      it('каждая обязательная переменная есть в каждом артефакте', () => {
        expect(result.violations).toEqual([]);
      });
    });
  },

  /** Требования платформы на каждом поде релиза — включая хуки, джобы и сайдкары. */
  podRequirements(
    config: ArchConfig,
    options: {
      readonly manifests: readonly string[];
      readonly loadYaml: (text: string) => unknown;
      readonly require?: readonly PodRequirement[];
      readonly minPods: number;
    },
  ): void {
    describe('архитектура: требования платформы — у каждого пода релиза', () => {
      const result = evaluatePodRequirements(config, options);
      registerGateControl(
        'podRequirements',
        (control) =>
          evaluatePodRequirements(control, { manifests: ['rendered.yaml'], loadYaml: options.loadYaml })
            .violations,
      );

      it('выборка не выродилась: поды найдены', () => {
        expect(result.pods.length).toBeGreaterThan(options.minPods);
      });

      it('у каждого пода и контейнера требования выполнены', () => {
        expect(result.violations).toEqual([]);
      });
    });
  },
};

// Объект правил общий для процесса: подмена `rules.<правило>` в любой зависимости выключала бы гейт.
deepFreeze(rules);
