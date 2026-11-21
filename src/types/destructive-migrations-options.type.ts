/** Вход evaluateDestructiveMigrations. */
export interface DestructiveMigrationsOptions {
  /** Абсолютный путь каталога миграций drizzle (с `meta/_journal.json`). */
  readonly migrationsFolder: string;
  /**
   * Содержимое allowlist (массив DestructiveMigrationAllowlistEntry). Тип —
   * `unknown`: JSON проекта проверяется здесь же, запись не той формы — нарушение
   * в `invalid`, а не падение и не пропуск.
   */
  readonly allowlist: unknown;
  /** Путь allowlist для сообщения об отсутствующей записи (только текст). */
  readonly allowlistPath?: string;
  /** Нижняя граница длины причины. По умолчанию — DESTRUCTIVE_MIGRATION_DEFAULTS.minReasonLength. */
  readonly minReasonLength?: number;
  /** Каталог, от которого разрешается drizzle-orm (по умолчанию — каталог миграций). */
  readonly drizzleFrom?: string;
}
