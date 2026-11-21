import type { ReviewedMigrationOperation } from './reviewed-migration-operation.type';

/**
 * Итог классификации оператора миграции.
 *
 * `classified` с пустым `findings` — аддитивный оператор (CREATE, COMMENT,
 * ADD CONSTRAINT на таблице этой же миграции…). Непустой `findings` — операции,
 * требующие причины, с объектом каждой (`таблица.колонка`,
 * `таблица.ограничение`, имя объекта; у DO объект пуст — номер блока в миграции
 * ставит гейт).
 *
 * `unclassified` — форма, которую классификатор не знает. Это НЕ «безопасно»:
 * гейт считает такой оператор нарушением, и выход — научить классификатор.
 */
export type MigrationStatementClass =
  | {
      readonly kind: 'classified';
      readonly findings: ReadonlyArray<{
        readonly operation: ReviewedMigrationOperation;
        readonly object: string;
      }>;
    }
  | { readonly kind: 'unclassified'; readonly reason: string };
