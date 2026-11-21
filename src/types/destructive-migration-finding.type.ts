import type { ReviewedMigrationOperation } from './reviewed-migration-operation.type';

/** Найденная операция, требующая причины; `statement` — укороченный текст оператора для сообщения. */
export interface DestructiveMigrationFinding {
  readonly migration: string;
  readonly operation: ReviewedMigrationOperation;
  readonly object: string;
  readonly statement: string;
}
