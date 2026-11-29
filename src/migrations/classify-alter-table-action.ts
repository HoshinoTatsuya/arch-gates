import type { MigrationStatementClass } from '../types/migration-statement-class.type';
import type { ReviewedMigrationOperation } from '../types/reviewed-migration-operation.type';
import { SQL_IDENTIFIER_PATTERN } from './sql-identifier-pattern.constant';
import { sqlObjectName } from './sql-object-name';
import { unnamedConstraintObject } from './unnamed-constraint-object';

/**
 * One action of `ALTER TABLE <table> …` (the actions of one statement are separated
 * by top-level commas).
 *
 * The order of checks matters: `ADD CONSTRAINT` before `ADD [COLUMN]`, `DROP
 * CONSTRAINT` before `DROP [COLUMN]`, otherwise the keyword would be read as
 * a column name. An unknown action is `unclassified`, not "safe".
 *
 * `createdInMigration`: the table was created earlier in the same migration: no
 * other session sees it, and a constraint on it narrows nothing.
 * A constraint on an EXISTING table is an `ADD CONSTRAINT` finding: CHECK
 * (`col IS NOT NULL` is the same narrowing as SET NOT NULL), UNIQUE, PRIMARY KEY
 * and FOREIGN KEY start rejecting inserts of the previous app version. NOT
 * VALID does not change that: it does not check rows already stored, while new ones
 * are checked at once. Treating any ADD CONSTRAINT as additive is a hole: the verdict
 * is strict.
 *
 * An unnamed constraint is named by its kind and what it is applied to
 * (unnamedConstraintObject): `t.unique(a)`, `t.check(<expression>)`,
 * `t.primary_key`.
 *
 * `ADD [CONSTRAINT …] PRIMARY KEY USING INDEX i` is a finding too, although
 * the index already holds uniqueness: the key columns become NOT NULL (the same
 * narrowing as SET NOT NULL, with a check of the whole table if the columns allowed
 * NULL), and all of it under ACCESS EXCLUSIVE.
 *
 * A constraint in the definition of a new column (`ADD COLUMN c uuid REFERENCES u(id)`,
 * `… UNIQUE`, `… CHECK (…)`, `… PRIMARY KEY`) on an existing table is the same
 * `ADD CONSTRAINT` finding: UNIQUE and PRIMARY KEY build an index over the whole table
 * under ACCESS EXCLUSIVE, a foreign key also locks the table it
 * references, and with a DEFAULT the check falls on every existing row and on
 * inserts of the previous version, which does not know about the column.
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
      ? { kind: 'unclassified', reason: `ADD CONSTRAINT: constraint is not parsed — "${action}"` }
      : { kind: 'classified', findings: [{ operation: 'ADD CONSTRAINT', object }] };
  }

  if (
    test(String.raw`ALTER (?:COLUMN )?${ident} (?:DROP NOT NULL|SET DEFAULT .+)`) ||
    // Validating a constraint added NOT VALID: the narrowing already happened at
    // ADD (the finding is there), VALIDATE only reads the stored rows under SHARE UPDATE
    // EXCLUSIVE: reads and writes of the previous version go on, and an offending row
    // fails the migration loudly. VALIDATE holds only with ADD in the same
    // transaction, and that is already an ADD CONSTRAINT finding with a reason.
    test(String.raw`VALIDATE CONSTRAINT ${ident}`) ||
    // Autovacuum thresholds of a table: when to run
    // vacuum, not the schema and not the data (SHARE UPDATE EXCLUSIVE, reads and writes
    // go on). Other storage parameters (fillfactor etc.) stay
    // unknown, as does autovacuum_enabled: `= 0` of the same numeric form
    // switches off vacuum of the table.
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
      return { kind: 'unclassified', reason: `ADD COLUMN: column is not parsed — "${action}"` };
    }
    // A column without a default value and with NOT NULL breaks inserts of the previous
    // version, which does not know about the column.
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
        return { kind: 'unclassified', reason: `ADD COLUMN: constraint is not parsed — "${action}"` };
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
        ? { kind: 'unclassified', reason: `${operation}: object is not parsed — "${action}"` }
        : { kind: 'classified', findings: [{ operation, object }] };
    }
  }

  return {
    kind: 'unclassified',
    reason: `ALTER TABLE ${table}: action is unknown to the gate — "${action}"`,
  };
}
