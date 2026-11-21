import type { MigrationStatementClass } from '../types/migration-statement-class.type';
import type { ReviewedMigrationOperation } from '../types/reviewed-migration-operation.type';
import { SQL_IDENTIFIER_PATTERN } from './sql-identifier-pattern.constant';
import { sqlObjectName } from './sql-object-name';
import { unnamedConstraintObject } from './unnamed-constraint-object';

/**
 * Одно действие `ALTER TABLE <таблица> …` (действия одного оператора делятся
 * запятыми верхнего уровня).
 *
 * Порядок проверок важен: `ADD CONSTRAINT` раньше `ADD [COLUMN]`, `DROP
 * CONSTRAINT` раньше `DROP [COLUMN]` — иначе ключевое слово прочиталось бы
 * именем колонки. Незнакомое действие — `unclassified`, а не «безопасно».
 *
 * `createdInMigration` — таблица создана раньше в этой же миграции: её не
 * видит ни одна другая сессия, и ограничение на ней ничего не сужает.
 * Ограничение на СУЩЕСТВУЮЩЕЙ таблице — находка `ADD CONSTRAINT`: CHECK
 * (`col IS NOT NULL` — то же сужение, что SET NOT NULL), UNIQUE, PRIMARY KEY
 * и FOREIGN KEY начинают отвергать вставки прежней версии приложения. NOT
 * VALID этого не меняет: он не проверяет строки, которые уже лежат, а новые
 * проверяет сразу. Считать любое ADD CONSTRAINT аддитивным — дыра: вердикт
 * строгий.
 *
 * Безымянное ограничение называется видом и тем, на что наложено
 * (unnamedConstraintObject): `t.unique(a)`, `t.check(<выражение>)`,
 * `t.primary_key`.
 *
 * `ADD [CONSTRAINT …] PRIMARY KEY USING INDEX i` — тоже находка, хотя
 * уникальность уже держит индекс: колонки ключа становятся NOT NULL (то же
 * сужение, что SET NOT NULL, с проверкой всей таблицы, если колонки допускали
 * NULL), и всё это под ACCESS EXCLUSIVE.
 *
 * Ограничение в определении новой колонки (`ADD COLUMN c uuid REFERENCES u(id)`,
 * `… UNIQUE`, `… CHECK (…)`, `… PRIMARY KEY`) на существующей таблице — та же
 * находка `ADD CONSTRAINT`: UNIQUE и PRIMARY KEY строят индекс по всей таблице
 * под ACCESS EXCLUSIVE, внешний ключ берёт блокировку и на таблицу, на которую
 * ссылается, а с DEFAULT проверка ложится на каждую существующую строку и на
 * вставки прежней версии, о колонке не знающей.
 */
export function classifyAlterTableAction(
  table: string,
  action: string,
  createdInMigration: boolean,
): MigrationStatementClass {
  const ident = SQL_IDENTIFIER_PATTERN;
  const test = (pattern: string): RegExpExecArray | null => new RegExp(`^${pattern}$`, 'i').exec(action);
  const member = (raw: string | undefined): string | null => {
    const name = raw === undefined ? null : sqlObjectName(raw);
    return name === null ? null : `${table}.${name}`;
  };

  const addConstraint = test(
    String.raw`ADD (?:CONSTRAINT (${ident}) )?(PRIMARY KEY|UNIQUE|FOREIGN KEY|CHECK|EXCLUDE)\b(.*)`,
  );
  if (addConstraint !== null) {
    if (createdInMigration) {
      return { kind: 'classified', findings: [] };
    }
    const object =
      addConstraint[1] === undefined
        ? unnamedConstraintObject(table, addConstraint[2] ?? '', addConstraint[3] ?? '')
        : member(addConstraint[1]);
    return object === null
      ? { kind: 'unclassified', reason: `ADD CONSTRAINT: ограничение не разобрано — «${action}»` }
      : { kind: 'classified', findings: [{ operation: 'ADD CONSTRAINT', object }] };
  }

  if (
    test(String.raw`ALTER (?:COLUMN )?${ident} (?:DROP NOT NULL|SET DEFAULT .+)`) ||
    // Проверка ограничения, добавленного NOT VALID: сужение уже случилось при
    // ADD (находка там), VALIDATE только читает лежащие строки под SHARE UPDATE
    // EXCLUSIVE — чтение и запись прежней версии идут, а строка-нарушитель
    // роняет миграцию громко. Держит VALIDATE только при ADD в той же
    // транзакции — а это уже находка ADD CONSTRAINT с причиной.
    test(String.raw`VALIDATE CONSTRAINT ${ident}`) ||
    // Пороги автовакуума таблицы: когда запускать
    // вакуум, а не схема и не данные (SHARE UPDATE EXCLUSIVE, чтение и запись
    // идут). Прочие параметры хранения (fillfactor и т. п.) остаются
    // незнакомыми, как и autovacuum_enabled: `= 0` той же числовой формы
    // выключает вакуум таблицы.
    test(
      String.raw`SET ?\((?:autovacuum_(?!enabled\b)[a-z_]+ ?= ?[0-9.]+)(?:, ?autovacuum_(?!enabled\b)[a-z_]+ ?= ?[0-9.]+)*\)`,
    )
  ) {
    return { kind: 'classified', findings: [] };
  }

  if (test(String.raw`RENAME TO ${ident}`)) {
    return { kind: 'classified', findings: [{ operation: 'RENAME', object: table }] };
  }

  const addColumn = test(String.raw`ADD (?:COLUMN )?(?:IF NOT EXISTS )?(${ident}) (.+)`);
  if (addColumn !== null) {
    const column = member(addColumn[1]);
    if (column === null) {
      return { kind: 'unclassified', reason: `ADD COLUMN: колонка не разобрана — «${action}»` };
    }
    // Колонка без значения по умолчанию и с NOT NULL ломает вставки прежней
    // версии, которая о колонке не знает.
    const definition = addColumn[2] ?? '';
    const notNull = /\bNOT NULL\b|\bPRIMARY KEY\b/i.test(definition);
    const filled = /\bDEFAULT\b|\bGENERATED\b/i.test(definition);
    const findings: Array<{ operation: ReviewedMigrationOperation; object: string }> =
      notNull && !filled ? [{ operation: 'ADD COLUMN NOT NULL', object: column }] : [];
    if (createdInMigration) {
      return { kind: 'classified', findings };
    }
    const columnName = sqlObjectName(addColumn[1] ?? '') ?? '';
    const inline = definition.matchAll(
      new RegExp(String.raw`(?:\bCONSTRAINT (${ident}) )?\b(REFERENCES|UNIQUE|CHECK|PRIMARY KEY)\b`, 'gi'),
    );
    for (const match of inline) {
      const kind = (match[2] ?? '').toUpperCase();
      const object =
        match[1] === undefined
          ? unnamedConstraintObject(
              table,
              kind === 'REFERENCES' ? 'FOREIGN KEY' : kind,
              definition.slice(match.index + match[0].length),
              columnName,
            )
          : member(match[1]);
      if (object === null) {
        return { kind: 'unclassified', reason: `ADD COLUMN: ограничение не разобрано — «${action}»` };
      }
      findings.push({ operation: 'ADD CONSTRAINT', object });
    }
    return { kind: 'classified', findings };
  }

  const forms: Array<[string, ReviewedMigrationOperation]> = [
    [String.raw`DROP CONSTRAINT (?:IF EXISTS )?(${ident})(?: CASCADE| RESTRICT)?`, 'DROP CONSTRAINT'],
    [String.raw`DROP (?:COLUMN )?(?:IF EXISTS )?(${ident})(?: CASCADE| RESTRICT)?`, 'DROP COLUMN'],
    [String.raw`ALTER (?:COLUMN )?(${ident}) (?:SET DATA )?TYPE .+`, 'ALTER COLUMN TYPE'],
    [String.raw`ALTER (?:COLUMN )?(${ident}) SET NOT NULL`, 'SET NOT NULL'],
    [String.raw`ALTER (?:COLUMN )?(${ident}) DROP DEFAULT`, 'DROP DEFAULT'],
    [String.raw`RENAME (?:COLUMN |CONSTRAINT )?(${ident}) TO ${ident}`, 'RENAME'],
  ];

  for (const [pattern, operation] of forms) {
    const match = test(pattern);
    if (match !== null) {
      const object = member(match[1]);
      return object === null
        ? { kind: 'unclassified', reason: `${operation}: объект не разобран — «${action}»` }
        : { kind: 'classified', findings: [{ operation, object }] };
    }
  }

  return { kind: 'unclassified', reason: `ALTER TABLE ${table}: действие не известно гейту — «${action}»` };
}
