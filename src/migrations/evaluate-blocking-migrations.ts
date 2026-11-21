import type { DestructiveMigrationsOptions } from '../types/destructive-migrations-options.type';
import { BLOCKING_MIGRATION_OPERATIONS } from './blocking-migration-operations.constant';
import { classifyBlockingStatement } from './classify-blocking-statement';
import { evaluateMigrationGate } from './evaluate-migration-gate';

/**
 * Блокирующий DDL в миграциях drizzle — только с записью в allowlist и
 * причиной (`[{migration, operation, objects, reason}]`, операции —
 * BLOCKING_MIGRATION_OPERATIONS). Гейт разрушающего DDL отвечает за
 * совместимость с прежней версией приложения, а блокировок не проверяет:
 * `CREATE INDEX` без CONCURRENTLY, волатильный DEFAULT и `GENERATED … STORED`
 * там аддитивны — и останавливают запись в таблицу на всё время построения или
 * переписи (зонд аудита 15.11.2026). Причина записи — почему блокировка
 * безопасна (таблица мала: замер строк; окно обслуживания).
 *
 * Отчёт — той же формы, что у `evaluateDestructiveMigrations`; `unclassified`
 * здесь — только SQL, который не разобран (полноту форм держит гейт
 * разрушающего DDL).
 */
export function evaluateBlockingMigrations(
  options: DestructiveMigrationsOptions,
): ReturnType<typeof evaluateMigrationGate> {
  const proofs = { checks: new Map<string, string>(), notNull: new Set<string>() };
  return evaluateMigrationGate(options, {
    classify: (masked, createdTables) => ({
      kind: 'classified',
      findings: classifyBlockingStatement(masked, createdTables, proofs),
    }),
    operations: BLOCKING_MIGRATION_OPERATIONS,
    allowlistName: 'allowlist блокирующего DDL',
    hint: (allowlistPath) =>
      `Оператор держит блокировку таблицы на всё время работы: CONCURRENTLY, NOT VALID + VALIDATE, колонка без DEFAULT с бэкфиллом порциями — либо запись в ${allowlistPath} с причиной (замер размера таблицы, окно обслуживания)`,
  });
}
