import { deepFreeze } from '../../deep-freeze';

/** Словари разбора вызова jest. */
export const JEST_INVOCATION = {
  /** Имена файла конфигурации jest в корне пакета. */
  configs: [
    'jest.config.js',
    'jest.config.cjs',
    'jest.config.mjs',
    'jest.config.ts',
    'jest.config.mts',
    'jest.config.cts',
    'jest.config.json',
  ] as readonly string[],
  /**
   * Переменные окружения раннера групп и их потолки: `workers` — предел
   * воркеров правила, `groupTests` — предел тестов в группе. `JEST_GROUP_WORKERS=16
   * jest-groups …` поднимает 16 воркеров на группу — тот же полный прогон на
   * все ядра, только по частям.
   */
  groupEnv: { JEST_GROUP_WORKERS: 'workers', JEST_GROUP_MAX_TESTS: 'groupTests' } as Readonly<
    Record<string, 'workers' | 'groupTests'>
  >,
  /**
   * Шаблоны выборки, сужающие прогон: позиционные и `--testPathPatterns`.
   * `--testNamePattern`/`-t` сюда НЕ входит: он фильтрует имена тестов, а
   * загружает и исполняет каждый файл набора — по нагрузке это полный прогон.
   */
  pathPatternOptions: ['testPathPatterns', 'testPathPattern'] as readonly string[],
  /** Канонические имена ключей, с которыми jest не запускает тесты. */
  nonRunningOptions: ['version', 'help', 'listTests', 'clearCache', 'showConfig'] as readonly string[],
  /**
   * Где искать файлы тестов, чтобы проверить, сужает ли шаблон выборку:
   * имена, которые jest берёт по умолчанию, и `*.db-spec.ts`-подобные.
   */
  testFile: /(?:^|\/)__tests__\/|[.-](?:spec|test)\.[cm]?[jt]sx?$/,
};

deepFreeze(JEST_INVOCATION);
