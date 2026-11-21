import type { MigrationStatementClass } from '../types/migration-statement-class.type';
import type { ReviewedMigrationOperation } from '../types/reviewed-migration-operation.type';
import { classifyAlterTableAction } from './classify-alter-table-action';
import { DATA_MODIFYING_KEYWORDS } from './data-modifying-keywords.constant';
import { DOLLAR_BODY_PLACEHOLDER } from './dollar-body-placeholder.constant';
import { MIGRATION_TRANSACTION_SETTINGS } from './migration-transaction-settings.constant';
import { splitTopLevelCommas } from './split-top-level-commas';
import { SQL_IDENTIFIER_PATTERN } from './sql-identifier-pattern.constant';
import { sqlObjectName } from './sql-object-name';
import { SQL_QUALIFIED_NAME_PATTERN } from './sql-qualified-name-pattern.constant';

/**
 * Классификация оператора миграции по тексту без литералов (`masked` из
 * splitSqlStatements).
 *
 * Список форм ЗАКРЫТЫЙ в обе стороны: известные аддитивные формы, известные
 * формы, требующие причины, и всё остальное — `unclassified`. Незнакомый
 * оператор не считается безопасным: иначе новая форма удаления (`ALTER TABLE …
 * SET SCHEMA`, `TRUNCATE`, `UPDATE` без условия) проходила бы гейт молча.
 * Научить классификатор новой форме — правка этого файла и его спеки, а не
 * запись в allowlist.
 *
 * Формы: `createdTables`, `CREATE [OR REPLACE] FUNCTION|PROCEDURE`, `DROP
 * FUNCTION|PROCEDURE`, `CREATE [OR REPLACE] VIEW`, `CREATE MATERIALIZED VIEW`,
 * `CREATE TABLE … AS`, `CREATE INDEX CONCURRENTLY`, `DROP INDEX CONCURRENTLY`,
 * `CREATE UNIQUE INDEX` (на существующей таблице — находка),
 * сид `INSERT … ON CONFLICT DO NOTHING`, `SET LOCAL` из закрытого списка,
 * пороги автовакуума, `DELETE` и `WITH … DELETE`.
 *
 * `createdTables` — таблицы, созданные раньше в этой же миграции
 * (createdTableOf по её предыдущим операторам): ограничение на них прежнюю
 * версию приложения не задевает.
 */
export function classifyMigrationStatement(
  masked: string,
  createdTables: ReadonlySet<string> = new Set(),
): MigrationStatementClass {
  const statement = masked.trim();
  const ident = SQL_IDENTIFIER_PATTERN;
  const qname = SQL_QUALIFIED_NAME_PATTERN;
  const body = DOLLAR_BODY_PLACEHOLDER.replaceAll('$', '\\$');
  const test = (pattern: string): RegExpExecArray | null => new RegExp(`^${pattern}$`, 'i').exec(statement);

  if (test(String.raw`DO (?:LANGUAGE \w+ )?${body}(?: LANGUAGE \w+)?`)) {
    return { kind: 'classified', findings: [{ operation: 'DO', object: '' }] };
  }

  // Функция и процедура. Тело к этому моменту вынуто (`AS $body$`), поэтому
  // форма распознаётся по заголовку. Голый CREATE аддитивен: объекта ещё нет,
  // прежняя версия его не вызывает, а существующий уронит миграцию громко
  // («already exists»). OR REPLACE — находка: он МОЛЧА меняет тело живой
  // функции или процедуры, а индексы по выражениям на IMMUTABLE-функции
  // остаются посчитанными старым телом, пока их не перестроят.
  const createRoutine = test(String.raw`CREATE (OR REPLACE )?(FUNCTION|PROCEDURE) (${qname}) ?\(.*\) .+`);
  if (createRoutine !== null) {
    if (createRoutine[1] === undefined) {
      return { kind: 'classified', findings: [] };
    }
    const operation = `REPLACE ${(createRoutine[2] ?? '').toUpperCase()}` as ReviewedMigrationOperation;
    const object = sqlObjectName(createRoutine[3] ?? '');
    return object === null
      ? { kind: 'unclassified', reason: `${operation}: имя не разобрано — «${statement}»` }
      : { kind: 'classified', findings: [{ operation, object }] };
  }

  // Удаление функции или процедуры: прежняя версия, которая её вызывает,
  // получает «does not exist». Объект — имя без списка аргументов: перегрузки
  // одного имени покрывает одна запись (причина пишется про функцию, а не про
  // сигнатуру).
  const dropRoutine = test(String.raw`DROP (FUNCTION|PROCEDURE) (?:IF EXISTS )?(.+?)(?: CASCADE| RESTRICT)?`);
  if (dropRoutine !== null) {
    const operation = `DROP ${(dropRoutine[1] ?? '').toUpperCase()}` as ReviewedMigrationOperation;
    const signature = new RegExp(String.raw`^(${qname}) ?(?:\(.*\))?$`);
    const names = splitTopLevelCommas(dropRoutine[2] ?? '').map((part) => {
      const match = signature.exec(part);
      return match === null ? null : sqlObjectName(match[1] ?? '');
    });
    const objects = names.filter((name): name is string => name !== null);
    return objects.length === 0 || objects.length !== names.length
      ? { kind: 'unclassified', reason: `${operation}: имена не разобраны — «${statement}»` }
      : { kind: 'classified', findings: objects.map((object) => ({ operation, object })) };
  }

  // Представление. Голое CREATE VIEW аддитивно: объекта нет, прежняя версия
  // его не читает, при создании запрос не исполняется. OR REPLACE — находка:
  // прежняя версия, читающая представление, молча получает другой результат.
  const replaceView = test(String.raw`CREATE OR REPLACE (?:RECURSIVE )?VIEW (${qname}) .+`);
  if (replaceView !== null) {
    const object = sqlObjectName(replaceView[1] ?? '');
    return object === null
      ? { kind: 'unclassified', reason: `REPLACE VIEW: имя не разобрано — «${statement}»` }
      : { kind: 'classified', findings: [{ operation: 'REPLACE VIEW', object }] };
  }

  // Новая таблица из запроса и материализованное представление аддитивны (под
  // запросом — только чтение исходных таблиц), но запрос ИСПОЛНЯЕТСЯ при
  // создании: запись в живые строки внутри него (CTE с UPDATE, DELETE) делает
  // форму незнакомой. `EXECUTE` вместо запроса — тоже незнакомая форма.
  const query = String.raw`AS \(?(?:SELECT|TABLE|VALUES|WITH)\b.*`;
  if (
    test(String.raw`CREATE TABLE (?:IF NOT EXISTS )?${qname}(?: ?\([^()]*\))? ${query}`) ||
    test(String.raw`CREATE MATERIALIZED VIEW (?:IF NOT EXISTS )?${qname}(?: ?\([^()]*\))?(?: .+?)? ${query}`)
  ) {
    return new RegExp(String.raw`\b(?:${DATA_MODIFYING_KEYWORDS.join('|')})\b`, 'i').test(statement)
      ? { kind: 'unclassified', reason: `запрос создания объекта пишет в строки — «${statement}»` }
      : { kind: 'classified', findings: [] };
  }

  // Уникальный индекс на СУЩЕСТВУЮЩЕЙ таблице — то же сужение, что `ADD
  // CONSTRAINT … UNIQUE`: вставка прежней версии, повторяющая значение,
  // начинает отказывать (а на строках-дублях построение падает посреди
  // выкатки). CONCURRENTLY снимает блокировку записи, но не сужение. На
  // таблице, созданной той же миграцией, — аддитивно. Объект — `таблица.индекс`,
  // как у ограничений.
  const uniqueIndex = test(
    String.raw`CREATE UNIQUE INDEX (?:CONCURRENTLY )?(?:IF NOT EXISTS )?(${ident}) ON (?:ONLY )?(${qname}) .+`,
  );
  if (uniqueIndex !== null) {
    const index = sqlObjectName(uniqueIndex[1] ?? '');
    const table = sqlObjectName(uniqueIndex[2] ?? '');
    if (index === null || table === null) {
      return { kind: 'unclassified', reason: `CREATE UNIQUE INDEX: имя не разобрано — «${statement}»` };
    }
    return createdTables.has(table)
      ? { kind: 'classified', findings: [] }
      : { kind: 'classified', findings: [{ operation: 'CREATE UNIQUE INDEX', object: `${table}.${index}` }] };
  }

  if (
    test(String.raw`CREATE EXTENSION (?:IF NOT EXISTS )?${ident}(?: WITH SCHEMA ${ident})?`) ||
    test(String.raw`CREATE TYPE ${qname} AS ENUM ?\(.*\)`) ||
    test(String.raw`CREATE TABLE (?:IF NOT EXISTS )?${qname} ?\(.*\)`) ||
    // CONCURRENTLY строит индекс, не блокируя запись (в транзакции мигратора
    // Postgres его не исполнит — отказ громкий). Имя индекса — без схемы: так
    // требует грамматика Postgres, индекс живёт в схеме своей таблицы.
    test(
      String.raw`CREATE (?:UNIQUE )?INDEX (?:CONCURRENTLY )?(?:IF NOT EXISTS )?${ident} ON (?:ONLY )?${qname} .+`,
    ) ||
    test(String.raw`CREATE (?:RECURSIVE )?VIEW ${qname} ?(?:\(.*?\) ?)?(?:WITH ?\(.*?\) )?AS .+`) ||
    test(String.raw`COMMENT ON .+ IS (?:''|NULL)`) ||
    test(String.raw`ALTER TYPE ${qname} ADD VALUE (?:IF NOT EXISTS )?''.*`)
  ) {
    return { kind: 'classified', findings: [] };
  }

  // Параметр на время транзакции мигратора (память сортировки построения
  // индекса) — только из закрытого списка (MIGRATION_TRANSACTION_SETTINGS);
  // голый SET остался бы в сеансе.
  if (test(String.raw`SET LOCAL (?:${MIGRATION_TRANSACTION_SETTINGS.join('|')}) (?:=|TO) (?:''|[0-9]+)`)) {
    return { kind: 'classified', findings: [] };
  }

  // Сид строк: INSERT, который на конфликте НЕ ДЕЛАЕТ НИЧЕГО, аддитивен —
  // существующую строку он не трогает (её значение, возможно уже правленное
  // руками или админкой, остаётся), новую добавляет. Форма узкая намеренно:
  // `ON CONFLICT … DO UPDATE` перезаписывает живые строки, INSERT без ON
  // CONFLICT на занятом ключе роняет миграцию — оба остаются незнакомыми.
  // Строки к этому моменту вынуты (`''`), поэтому `DO NOTHING` в конце — слова
  // оператора, а не значения.
  if (
    test(
      String.raw`INSERT INTO ${qname} ?\(.*\) (?:VALUES|SELECT) .+ ON CONFLICT(?: ?\([^()]*\))? DO NOTHING`,
    )
  ) {
    return { kind: 'classified', findings: [] };
  }

  // Удаление строк: DELETE и CTE с DELETE (перенос в архив — `WITH moved AS
  // (DELETE … RETURNING …) INSERT INTO архив …`). Требует причины. Внутри WITH
  // знакомы только DELETE и INSERT (аддитивен); UPDATE, TRUNCATE, MERGE и
  // `ON CONFLICT … DO UPDATE` перезаписывают живые строки — форма незнакомая.
  // WITH без DELETE — тоже: просто чтение миграции не нужно, а скрытую запись
  // классификатор обязан увидеть, а не пропустить.
  if (/^(?:DELETE FROM|WITH) /i.test(statement)) {
    if (/\b(?:UPDATE|TRUNCATE|MERGE)\b/i.test(statement)) {
      return {
        kind: 'unclassified',
        reason: `запись поверх живых строк (UPDATE/TRUNCATE/MERGE) — «${statement}»`,
      };
    }
    const names = [
      ...statement.matchAll(new RegExp(String.raw`\bDELETE FROM (?:ONLY )?(${qname})`, 'gi')),
    ].map((match) => sqlObjectName(match[1] ?? ''));
    const tables = names.filter((name): name is string => name !== null);
    return tables.length === 0 || tables.length !== names.length
      ? { kind: 'unclassified', reason: `DELETE: таблица не разобрана — «${statement}»` }
      : { kind: 'classified', findings: tables.map((object) => ({ operation: 'DELETE' as const, object })) };
  }

  // `DROP INDEX CONCURRENTLY` — то же удаление индекса, только без блокировки
  // записи: находка DROP INDEX, а не незнакомая форма.
  const drop = test(
    String.raw`DROP (TABLE|TYPE|INDEX|VIEW|MATERIALIZED VIEW|SEQUENCE|EXTENSION|SCHEMA|DOMAIN)(?:(?<=INDEX) CONCURRENTLY)? (?:IF EXISTS )?(.+?)(?: CASCADE| RESTRICT)?`,
  );
  if (drop !== null) {
    const operation = `DROP ${(drop[1] ?? '').toUpperCase()}` as ReviewedMigrationOperation;
    const names = splitTopLevelCommas(drop[2] ?? '').map(sqlObjectName);
    const objects = names.filter((name): name is string => name !== null);
    return objects.length === 0 || objects.length !== names.length
      ? { kind: 'unclassified', reason: `${operation}: имена не разобраны — «${statement}»` }
      : { kind: 'classified', findings: objects.map((object) => ({ operation, object })) };
  }

  const renameObject = test(
    String.raw`ALTER (?:TYPE|INDEX|SEQUENCE|VIEW|MATERIALIZED VIEW) (?:IF EXISTS )?(${qname}) RENAME .+`,
  );
  if (renameObject !== null) {
    const object = sqlObjectName(renameObject[1] ?? '');
    return object === null
      ? { kind: 'unclassified', reason: `RENAME: имя не разобрано — «${statement}»` }
      : { kind: 'classified', findings: [{ operation: 'RENAME', object }] };
  }

  const alterTable = test(String.raw`ALTER TABLE (?:IF EXISTS )?(?:ONLY )?(${qname}) (.+)`);
  if (alterTable !== null) {
    const table = sqlObjectName(alterTable[1] ?? '');
    if (table === null) {
      return { kind: 'unclassified', reason: `ALTER TABLE: таблица не разобрана — «${statement}»` };
    }
    const findings: Array<{ operation: ReviewedMigrationOperation; object: string }> = [];
    for (const action of splitTopLevelCommas(alterTable[2] ?? '')) {
      const verdict = classifyAlterTableAction(table, action, createdTables.has(table));
      if (verdict.kind === 'unclassified') {
        return verdict;
      }
      findings.push(...verdict.findings);
    }
    return { kind: 'classified', findings };
  }

  return { kind: 'unclassified', reason: `форма оператора не известна гейту — «${statement}»` };
}
