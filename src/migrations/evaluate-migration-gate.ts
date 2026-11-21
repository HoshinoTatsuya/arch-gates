import { failureText } from '../errors/failure-text';
import { judgeReasons } from '../ratchet/judge-reasons';
import type { DestructiveMigrationAllowlistEntry } from '../types/destructive-migration-allowlist-entry.type';
import type { DestructiveMigrationsOptions } from '../types/destructive-migrations-options.type';
import type { JournaledMigration } from '../types/journaled-migration.type';
import type { SqlStatement } from '../types/sql-statement.type';
import { createdTableOf } from './created-table-of';
import { DESTRUCTIVE_MIGRATION_DEFAULTS } from './destructive-migration-defaults.constant';
import { readJournaledMigrations } from './read-journaled-migrations';
import { splitSqlStatements } from './split-sql-statements';

/**
 * Гейт миграций drizzle с allowlist `[{migration, operation, objects, reason}]`
 * — общий ход для разрушающего (`evaluateDestructiveMigrations`) и блокирующего
 * (`evaluateBlockingMigrations`) DDL: журнал читается мигратором, куски
 * делятся на операторы, `strategy.classify` даёт находки или `unclassified`,
 * находки сверяются с записями. Один ход на оба гейта: второй, написанный
 * копией, разошёлся бы с первым в форме записи и в сообщениях.
 */
export function evaluateMigrationGate(
  options: DestructiveMigrationsOptions,
  strategy: {
    readonly classify: (
      masked: string,
      createdTables: ReadonlySet<string>,
    ) =>
      | {
          readonly kind: 'classified';
          readonly findings: ReadonlyArray<{ operation: string; object: string }>;
        }
      | { readonly kind: 'unclassified'; readonly reason: string };
    readonly operations: readonly string[];
    readonly allowlistName: string;
    readonly hint: (allowlistPath: string) => string;
  },
): {
  readonly readFailure: string | null;
  readonly migrations: readonly JournaledMigration[];
  readonly statementCount: number;
  readonly findings: ReadonlyArray<{
    migration: string;
    operation: string;
    object: string;
    statement: string;
  }>;
  readonly allowed: readonly string[];
  readonly unclassified: readonly string[];
  readonly missing: readonly string[];
  readonly stale: readonly string[];
  readonly repeated: readonly string[];
  readonly invalid: readonly string[];
} {
  /** Ключ находки и записи allowlist. */
  const keyOf = (migration: string, operation: string, object: string): string =>
    `${migration} · ${operation} · ${object}`;

  /** Короткий текст оператора для сообщения. */
  const excerpt = (text: string): string => {
    const limit = DESTRUCTIVE_MIGRATION_DEFAULTS.excerptLength;
    return text.length > limit ? `${text.slice(0, limit - 3)}…` : text;
  };

  /**
   * Запись allowlist, приведённая к форме. Поле не той формы — нарушение, а не
   * падение: объекты — только строки (нестроковый объект ключом не становится).
   * Не объект — null и одно нарушение.
   */
  const readEntry = (
    raw: unknown,
    index: number,
    problems: string[],
  ): DestructiveMigrationAllowlistEntry | null => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      problems.push(`#${index}: запись не объект`);
      return null;
    }
    const record: Partial<Record<keyof DestructiveMigrationAllowlistEntry, unknown>> = raw;
    const text = (field: 'migration' | 'operation' | 'reason'): string => {
      const value = record[field];
      if (typeof value !== 'string') {
        problems.push(`#${index}: поле ${field} не строка`);
        return '';
      }
      return value;
    };
    const migration = text('migration');
    const operation = text('operation');
    const reason = text('reason');
    if (!Array.isArray(record.objects)) {
      problems.push(`#${index}: поле objects не массив`);
    }
    const rawObjects: readonly unknown[] = Array.isArray(record.objects) ? record.objects : [];
    const objects = rawObjects.filter((object): object is string => typeof object === 'string');
    if (objects.length !== rawObjects.length) {
      problems.push(`#${index}: объект не строка`);
    }
    return { migration, operation, objects, reason };
  };

  const minReasonLength = options.minReasonLength ?? DESTRUCTIVE_MIGRATION_DEFAULTS.minReasonLength;
  const allowlistPath = options.allowlistPath ?? strategy.allowlistName;

  let migrations: readonly JournaledMigration[] = [];
  let readFailure: string | null = null;
  try {
    migrations = readJournaledMigrations(
      options.migrationsFolder,
      options.drizzleFrom === undefined ? {} : { drizzleFrom: options.drizzleFrom },
    );
  } catch (error) {
    readFailure = failureText(error);
  }

  const findings: Array<{ migration: string; operation: string; object: string; statement: string }> = [];
  const unclassified: string[] = [];
  let statementCount = 0;

  for (const migration of migrations) {
    let doBlocks = 0;
    // Таблицы, созданные раньше в этой миграции: ограничение на них прежнюю
    // версию не задевает (classifyAlterTableAction).
    const createdTables = new Set<string>();
    for (const chunk of migration.chunks) {
      let statements: SqlStatement[] = [];
      try {
        statements = splitSqlStatements(chunk);
      } catch (error) {
        unclassified.push(`${migration.tag}: SQL не разобран — ${failureText(error)}`);
      }
      for (const statement of statements) {
        statementCount += 1;
        const verdict = strategy.classify(statement.masked, createdTables);
        const created = createdTableOf(statement.masked);
        if (created !== null) {
          createdTables.add(created);
        }
        if (verdict.kind === 'unclassified') {
          unclassified.push(`${migration.tag}: ${verdict.reason}`);
          continue;
        }
        for (const { operation, object } of verdict.findings) {
          if (operation === 'DO') {
            doBlocks += 1;
          }
          findings.push({
            migration: migration.tag,
            operation,
            object:
              operation === 'DO' ? `${DESTRUCTIVE_MIGRATION_DEFAULTS.doObjectPrefix}${doBlocks}` : object,
            statement: excerpt(statement.text),
          });
        }
      }
    }
  }

  const invalid: string[] = [];
  const rawEntries: readonly unknown[] = Array.isArray(options.allowlist) ? options.allowlist : [];
  if (!Array.isArray(options.allowlist)) {
    invalid.push('allowlist не массив записей');
  }

  const tags = migrations.map((migration) => migration.tag);
  const operations: readonly string[] = strategy.operations;
  // Причины длиннее порога — на суд заглушек и совпадений (`judgeReasons`):
  // одна фраза у записей разных миграций не объясняет ни одну.
  const longReasons: Array<readonly [string, string]> = [];
  const entries = rawEntries.flatMap((raw, index) => {
    const entry = readEntry(raw, index, invalid);
    if (entry === null) {
      return [];
    }
    invalid.push(
      ...(tags.includes(entry.migration) ? [] : [`#${index}: миграции «${entry.migration}» нет в журнале`]),
      ...(operations.includes(entry.operation)
        ? []
        : [`#${index}: операция «${entry.operation}» не известна`]),
      ...(entry.objects.length > 0 ? [] : [`#${index}: пустой список объектов`]),
      ...(entry.reason.trim().length >= minReasonLength
        ? []
        : [`#${index}: причина короче ${minReasonLength} знаков`]),
    );
    if (entry.reason.trim().length >= minReasonLength) {
      longReasons.push([`#${index}`, entry.reason]);
    }
    return [entry];
  });
  const verdicts = judgeReasons(longReasons, minReasonLength);
  invalid.push(...longReasons.flatMap(([key]) => verdicts.get(key) ?? []));

  const allowed = entries.flatMap((entry) =>
    entry.objects.map((object) => keyOf(entry.migration, entry.operation, object)),
  );
  const found = findings.map((finding) => keyOf(finding.migration, finding.operation, finding.object));

  const missing = findings
    .filter((finding) => !allowed.includes(keyOf(finding.migration, finding.operation, finding.object)))
    .map(
      (finding) =>
        `${keyOf(finding.migration, finding.operation, finding.object)} — «${finding.statement}». ${strategy.hint(allowlistPath)}`,
    );

  // Запись, которой ничего не соответствует, прячет следующее нарушение с тем
  // же ключом.
  const stale = allowed.filter((key) => !found.includes(key));
  const repeated = allowed.filter((key, index) => allowed.indexOf(key) !== index);

  return {
    readFailure,
    migrations,
    statementCount,
    findings,
    allowed,
    unclassified,
    missing,
    stale,
    repeated,
    invalid,
  };
}
