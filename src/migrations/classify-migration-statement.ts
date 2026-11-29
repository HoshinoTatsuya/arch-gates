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
 * Classification of a migration statement by its text without literals (`masked` from
 * splitSqlStatements).
 *
 * The list of forms is CLOSED in both directions: known additive forms, known
 * forms that require a reason, and everything else is `unclassified`. An unknown
 * statement is not considered safe: otherwise a new form of removal (`ALTER TABLE …
 * SET SCHEMA`, `TRUNCATE`, `UPDATE` without a condition) would pass the gate silently.
 * Teaching the classifier a new form is an edit of this file and its spec, not
 * an allowlist entry.
 *
 * Forms: `createdTables`, `CREATE [OR REPLACE] FUNCTION|PROCEDURE`, `DROP
 * FUNCTION|PROCEDURE`, `CREATE [OR REPLACE] VIEW`, `CREATE MATERIALIZED VIEW`,
 * `CREATE TABLE … AS`, `CREATE INDEX CONCURRENTLY`, `DROP INDEX CONCURRENTLY`,
 * `CREATE UNIQUE INDEX` (on an existing table it is a finding),
 * a seed `INSERT … ON CONFLICT DO NOTHING`, `SET LOCAL` from the closed list,
 * autovacuum thresholds, `DELETE` and `WITH … DELETE`.
 *
 * `createdTables` are the tables created earlier in the same migration
 * (createdTableOf over its previous statements): a constraint on them does not
 * affect the previous version of the application.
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

  // Function and procedure. The body has been taken out by now (`AS $body$`), so
  // the form is recognised by its header. A bare CREATE is additive: the object does not
  // exist yet, the previous version does not call it, and an existing one fails the migration loudly
  // ("already exists"). OR REPLACE is a finding: it SILENTLY changes the body of a live
  // function or procedure, and indexes on expressions over IMMUTABLE functions
  // stay computed by the old body until they are rebuilt.
  const createRoutine = test(String.raw`CREATE (OR REPLACE )?(FUNCTION|PROCEDURE) (${qname}) ?\(.*\) .+`);
  if (createRoutine !== null) {
    if (createRoutine[1] === undefined) {
      return { kind: 'classified', findings: [] };
    }
    const operation = `REPLACE ${(createRoutine[2] ?? '').toUpperCase()}` as ReviewedMigrationOperation;
    const object = sqlObjectName(createRoutine[3] ?? '');
    return object === null
      ? { kind: 'unclassified', reason: `${operation}: name not parsed — "${statement}"` }
      : { kind: 'classified', findings: [{ operation, object }] };
  }

  // Dropping a function or procedure: the previous version that calls it
  // gets "does not exist". The object is the name without the argument list: overloads
  // of one name are covered by one entry (the reason is written about the function, not about
  // a signature).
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
      ? { kind: 'unclassified', reason: `${operation}: names not parsed — "${statement}"` }
      : { kind: 'classified', findings: objects.map((object) => ({ operation, object })) };
  }

  // View. A bare CREATE VIEW is additive: the object does not exist, the previous version
  // does not read it, and the query is not executed on creation. OR REPLACE is a finding:
  // the previous version reading the view silently gets a different result.
  const replaceView = test(String.raw`CREATE OR REPLACE (?:RECURSIVE )?VIEW (${qname}) .+`);
  if (replaceView !== null) {
    const object = sqlObjectName(replaceView[1] ?? '');
    return object === null
      ? { kind: 'unclassified', reason: `REPLACE VIEW: name not parsed — "${statement}"` }
      : { kind: 'classified', findings: [{ operation: 'REPLACE VIEW', object }] };
  }

  // A new table from a query and a materialized view are additive (under the
  // query there is only reading of source tables), but the query IS EXECUTED on
  // creation: a write to live rows inside it (a CTE with UPDATE, DELETE) makes
  // the form unknown. `EXECUTE` instead of a query is an unknown form too.
  const query = String.raw`AS \(?(?:SELECT|TABLE|VALUES|WITH)\b.*`;
  if (
    test(String.raw`CREATE TABLE (?:IF NOT EXISTS )?${qname}(?: ?\([^()]*\))? ${query}`) ||
    test(String.raw`CREATE MATERIALIZED VIEW (?:IF NOT EXISTS )?${qname}(?: ?\([^()]*\))?(?: .+?)? ${query}`)
  ) {
    return new RegExp(String.raw`\b(?:${DATA_MODIFYING_KEYWORDS.join('|')})\b`, 'i').test(statement)
      ? { kind: 'unclassified', reason: `object creation query writes to rows — "${statement}"` }
      : { kind: 'classified', findings: [] };
  }

  // A unique index on an EXISTING table is the same narrowing as `ADD
  // CONSTRAINT … UNIQUE`: an insert of the previous version that repeats a value
  // starts failing (and on duplicate rows the build fails in the middle of the
  // rollout). CONCURRENTLY removes the write lock, but not the narrowing. On a
  // table created by the same migration it is additive. The object is `table.index`,
  // as with constraints.
  const uniqueIndex = test(
    String.raw`CREATE UNIQUE INDEX (?:CONCURRENTLY )?(?:IF NOT EXISTS )?(${ident}) ON (?:ONLY )?(${qname}) .+`,
  );
  if (uniqueIndex !== null) {
    const index = sqlObjectName(uniqueIndex[1] ?? '');
    const table = sqlObjectName(uniqueIndex[2] ?? '');
    if (index === null || table === null) {
      return { kind: 'unclassified', reason: `CREATE UNIQUE INDEX: name not parsed — "${statement}"` };
    }
    return createdTables.has(table)
      ? { kind: 'classified', findings: [] }
      : { kind: 'classified', findings: [{ operation: 'CREATE UNIQUE INDEX', object: `${table}.${index}` }] };
  }

  if (
    test(String.raw`CREATE EXTENSION (?:IF NOT EXISTS )?${ident}(?: WITH SCHEMA ${ident})?`) ||
    test(String.raw`CREATE TYPE ${qname} AS ENUM ?\(.*\)`) ||
    test(String.raw`CREATE TABLE (?:IF NOT EXISTS )?${qname} ?\(.*\)`) ||
    // CONCURRENTLY builds the index without blocking writes (in the migrator transaction
    // Postgres will not execute it — the refusal is loud). The index name has no schema: the
    // Postgres grammar requires that, the index lives in the schema of its table.
    test(
      String.raw`CREATE (?:UNIQUE )?INDEX (?:CONCURRENTLY )?(?:IF NOT EXISTS )?${ident} ON (?:ONLY )?${qname} .+`,
    ) ||
    test(String.raw`CREATE (?:RECURSIVE )?VIEW ${qname} ?(?:\(.*?\) ?)?(?:WITH ?\(.*?\) )?AS .+`) ||
    test(String.raw`COMMENT ON .+ IS (?:''|NULL)`) ||
    test(String.raw`ALTER TYPE ${qname} ADD VALUE (?:IF NOT EXISTS )?''.*`)
  ) {
    return { kind: 'classified', findings: [] };
  }

  // A parameter for the duration of the migrator transaction (sort memory of an index
  // build) — only from the closed list (MIGRATION_TRANSACTION_SETTINGS);
  // a bare SET would stay in the session.
  if (test(String.raw`SET LOCAL (?:${MIGRATION_TRANSACTION_SETTINGS.join('|')}) (?:=|TO) (?:''|[0-9]+)`)) {
    return { kind: 'classified', findings: [] };
  }

  // Row seed: an INSERT that DOES NOTHING on conflict is additive —
  // it does not touch an existing row (its value, possibly already edited
  // by hand or through an admin panel, stays), and adds a new one. The form is narrow on purpose:
  // `ON CONFLICT … DO UPDATE` overwrites live rows, an INSERT without ON
  // CONFLICT on a taken key fails the migration — both stay unknown.
  // Strings have been taken out by now (`''`), so `DO NOTHING` at the end is words
  // of the statement, not values.
  if (
    test(
      String.raw`INSERT INTO ${qname} ?\(.*\) (?:VALUES|SELECT) .+ ON CONFLICT(?: ?\([^()]*\))? DO NOTHING`,
    )
  ) {
    return { kind: 'classified', findings: [] };
  }

  // Row deletion: DELETE and a CTE with DELETE (moving to an archive — `WITH moved AS
  // (DELETE … RETURNING …) INSERT INTO archive …`). Requires a reason. Inside WITH
  // only DELETE and INSERT (additive) are known; UPDATE, TRUNCATE, MERGE and
  // `ON CONFLICT … DO UPDATE` overwrite live rows — the form is unknown.
  // WITH without DELETE is unknown too: a plain read is not needed in a migration, and a hidden write
  // the classifier must see, not let through.
  if (/^(?:DELETE FROM|WITH) /i.test(statement)) {
    if (/\b(?:UPDATE|TRUNCATE|MERGE)\b/i.test(statement)) {
      return {
        kind: 'unclassified',
        reason: `write over live rows (UPDATE/TRUNCATE/MERGE) — "${statement}"`,
      };
    }
    const names = [
      ...statement.matchAll(new RegExp(String.raw`\bDELETE FROM (?:ONLY )?(${qname})`, 'gi')),
    ].map((match) => sqlObjectName(match[1] ?? ''));
    const tables = names.filter((name): name is string => name !== null);
    return tables.length === 0 || tables.length !== names.length
      ? { kind: 'unclassified', reason: `DELETE: table not parsed — "${statement}"` }
      : { kind: 'classified', findings: tables.map((object) => ({ operation: 'DELETE' as const, object })) };
  }

  // `DROP INDEX CONCURRENTLY` is the same index removal, only without a write
  // lock: a DROP INDEX finding, not an unknown form.
  const drop = test(
    String.raw`DROP (TABLE|TYPE|INDEX|VIEW|MATERIALIZED VIEW|SEQUENCE|EXTENSION|SCHEMA|DOMAIN)(?:(?<=INDEX) CONCURRENTLY)? (?:IF EXISTS )?(.+?)(?: CASCADE| RESTRICT)?`,
  );
  if (drop !== null) {
    const operation = `DROP ${(drop[1] ?? '').toUpperCase()}` as ReviewedMigrationOperation;
    const names = splitTopLevelCommas(drop[2] ?? '').map(sqlObjectName);
    const objects = names.filter((name): name is string => name !== null);
    return objects.length === 0 || objects.length !== names.length
      ? { kind: 'unclassified', reason: `${operation}: names not parsed — "${statement}"` }
      : { kind: 'classified', findings: objects.map((object) => ({ operation, object })) };
  }

  const renameObject = test(
    String.raw`ALTER (?:TYPE|INDEX|SEQUENCE|VIEW|MATERIALIZED VIEW) (?:IF EXISTS )?(${qname}) RENAME .+`,
  );
  if (renameObject !== null) {
    const object = sqlObjectName(renameObject[1] ?? '');
    return object === null
      ? { kind: 'unclassified', reason: `RENAME: name not parsed — "${statement}"` }
      : { kind: 'classified', findings: [{ operation: 'RENAME', object }] };
  }

  const alterTable = test(String.raw`ALTER TABLE (?:IF EXISTS )?(?:ONLY )?(${qname}) (.+)`);
  if (alterTable !== null) {
    const table = sqlObjectName(alterTable[1] ?? '');
    if (table === null) {
      return { kind: 'unclassified', reason: `ALTER TABLE: table not parsed — "${statement}"` };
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

  return { kind: 'unclassified', reason: `statement form is not known to the gate — "${statement}"` };
}
