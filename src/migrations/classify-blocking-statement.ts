import type { BLOCKING_MIGRATION_OPERATIONS } from './blocking-migration-operations.constant';
import { splitTopLevelCommas } from './split-top-level-commas';
import { SQL_IDENTIFIER_PATTERN } from './sql-identifier-pattern.constant';
import { sqlObjectName } from './sql-object-name';
import { SQL_QUALIFIED_NAME_PATTERN } from './sql-qualified-name-pattern.constant';
import { VOLATILE_SQL_FUNCTIONS } from './volatile-sql-functions.constant';

/**
 * Blocking forms of a migration statement (BLOCKING_MIGRATION_OPERATIONS), judged by
 * the text without literals (`masked`). A table created by the same migration
 * (`createdTables`) is empty: there is no one to block on it.
 *
 * `proofs` is the journal state shared by all migrations in order:
 * constraints `CHECK (col IS NOT NULL)` (`table.constraint` → column) and
 * proven columns (`table.column`) for which `SET NOT NULL` does not
 * scan. The function extends it as it goes.
 *
 * The list of forms is CLOSED in one direction: everything that did not match does not count
 * as blocking. Completeness is held by the destructive DDL gate (its `unclassified` is
 * an unknown form); this one answers for locks of known forms.
 */
export function classifyBlockingStatement(
  masked: string,
  createdTables: ReadonlySet<string>,
  proofs: { readonly checks: Map<string, string>; readonly notNull: Set<string> },
): Array<{ operation: (typeof BLOCKING_MIGRATION_OPERATIONS)[number]; object: string }> {
  const statement = masked.trim().replace(/\s+/g, ' ');
  const ident = SQL_IDENTIFIER_PATTERN;
  const qname = SQL_QUALIFIED_NAME_PATTERN;
  const test = (pattern: string): RegExpExecArray | null => new RegExp(`^${pattern}$`, 'i').exec(statement);
  const name = (raw: string | undefined): string => sqlObjectName(raw ?? '') ?? raw ?? '';

  const index = test(
    String.raw`CREATE (?:UNIQUE )?INDEX (CONCURRENTLY )?(?:IF NOT EXISTS )?(${ident} )?ON (?:ONLY )?(${qname}) .+`,
  );
  if (index !== null) {
    const table = name(index[3]);
    return index[1] !== undefined || createdTables.has(table)
      ? []
      : [
          {
            operation: 'CREATE INDEX',
            object: `${table}.${index[2] === undefined ? '(unnamed)' : name(index[2].trim())}`,
          },
        ];
  }
  const reindex = test(
    String.raw`REINDEX (?:\(.*?\) )?(TABLE|INDEX|SCHEMA|DATABASE|SYSTEM) (CONCURRENTLY )?(${qname})`,
  );
  if (reindex !== null) {
    return reindex[2] === undefined ? [{ operation: 'REINDEX', object: name(reindex[3]) }] : [];
  }
  const refresh = test(
    String.raw`REFRESH MATERIALIZED VIEW (CONCURRENTLY )?(${qname})(?: WITH (?:NO )?DATA)?`,
  );
  if (refresh !== null) {
    return refresh[1] === undefined
      ? [{ operation: 'REFRESH MATERIALIZED VIEW', object: name(refresh[2]) }]
      : [];
  }
  const vacuum = test(String.raw`VACUUM (?:\((?:[^)]*\b)?FULL\b[^)]*\)|FULL)(?: \w+)* ?(${qname})?`);
  if (vacuum !== null) {
    return [{ operation: 'VACUUM FULL', object: vacuum[1] === undefined ? '(all tables)' : name(vacuum[1]) }];
  }
  const cluster = test(String.raw`CLUSTER(?: VERBOSE)?(?: (${qname}))?(?: USING ${ident})?`);
  if (cluster !== null) {
    return [{ operation: 'CLUSTER', object: cluster[1] === undefined ? '(all tables)' : name(cluster[1]) }];
  }
  const lock = test(String.raw`LOCK (?:TABLE )?(?:ONLY )?(${qname})(?: IN .+ MODE)?(?: NOWAIT)?`);
  if (lock !== null) {
    return [{ operation: 'LOCK TABLE', object: name(lock[1]) }];
  }

  const alter = test(String.raw`ALTER TABLE (?:IF EXISTS )?(?:ONLY )?(${qname}) (.+)`);
  if (alter === null) {
    return [];
  }
  const table = name(alter[1]);
  const fresh = createdTables.has(table);
  const findings: Array<{ operation: (typeof BLOCKING_MIGRATION_OPERATIONS)[number]; object: string }> = [];
  const volatile = new RegExp(String.raw`\b(?:${VOLATILE_SQL_FUNCTIONS.join('|')})\s*\(`, 'i');
  for (const action of splitTopLevelCommas(alter[2] ?? '').map((part) => part.trim())) {
    const check = new RegExp(
      String.raw`^ADD (?:CONSTRAINT (${ident}) )?CHECK ?\(\s*\(?\s*(?:${ident}\.)?(${ident})\s*\)? IS NOT NULL\s*\)( NOT VALID)?$`,
      'i',
    ).exec(action);
    if (check !== null && check[1] !== undefined) {
      const constraint = `${table}.${name(check[1])}`;
      proofs.checks.set(constraint, name(check[2]));
      if (check[3] === undefined) {
        proofs.notNull.add(`${table}.${name(check[2])}`);
      }
    }
    const validate = new RegExp(String.raw`^VALIDATE CONSTRAINT (${ident})$`, 'i').exec(action);
    if (validate !== null) {
      const column = proofs.checks.get(`${table}.${name(validate[1])}`);
      if (column !== undefined) {
        proofs.notNull.add(`${table}.${column}`);
      }
    }
    if (fresh) {
      continue;
    }
    const add = new RegExp(String.raw`^ADD (?:COLUMN )?(?:IF NOT EXISTS )?(${ident}) (.+)$`, 'i').exec(
      action,
    );
    const constraintAdd = /^ADD (?:CONSTRAINT \S+ )?(FOREIGN KEY|CHECK|UNIQUE|PRIMARY KEY|EXCLUDE)\b/i.exec(
      action,
    );
    if (constraintAdd !== null) {
      const kind = (constraintAdd[1] ?? '').toUpperCase();
      const notValid = / NOT VALID$/i.test(action);
      const usingIndex = /\bUSING INDEX\b/i.test(action);
      const object = `${table}.${/^ADD CONSTRAINT (\S+)/i.exec(action)?.[1] === undefined ? kind.toLowerCase() : name(/^ADD CONSTRAINT (\S+)/i.exec(action)?.[1])}`;
      if (kind === 'FOREIGN KEY' && !notValid) {
        findings.push({ operation: 'ADD FOREIGN KEY', object });
      } else if (kind === 'CHECK' && !notValid) {
        findings.push({ operation: 'ADD CHECK', object });
      } else if ((kind === 'UNIQUE' || kind === 'PRIMARY KEY') && !usingIndex) {
        findings.push({ operation: kind === 'UNIQUE' ? 'ADD UNIQUE' : 'ADD PRIMARY KEY', object });
      }
    } else if (add !== null) {
      const column = `${table}.${name(add[1])}`;
      const definition = add[2] ?? '';
      if (/\bGENERATED ALWAYS AS ?\(.*\) STORED\b/i.test(definition)) {
        findings.push({ operation: 'ADD COLUMN STORED GENERATED', object: column });
      } else if (
        /^(?:small|big)?serial\b/i.test(definition) ||
        (/\bDEFAULT\b/i.test(definition) && volatile.test(definition))
      ) {
        findings.push({ operation: 'ADD COLUMN VOLATILE DEFAULT', object: column });
      }
      if (/\b(?:PRIMARY KEY|UNIQUE)\b/i.test(definition)) {
        findings.push({
          operation: /\bPRIMARY KEY\b/i.test(definition) ? 'ADD PRIMARY KEY' : 'ADD UNIQUE',
          object: column,
        });
      } else if (/\bCHECK ?\(/i.test(definition)) {
        findings.push({ operation: 'ADD CHECK', object: column });
      }
    }
    const notNull = new RegExp(String.raw`^ALTER (?:COLUMN )?(${ident}) SET NOT NULL$`, 'i').exec(action);
    if (notNull !== null && !proofs.notNull.has(`${table}.${name(notNull[1])}`)) {
      findings.push({ operation: 'SET NOT NULL', object: `${table}.${name(notNull[1])}` });
    }
    const type = new RegExp(String.raw`^ALTER (?:COLUMN )?(${ident}) (?:SET DATA )?TYPE .+$`, 'i').exec(
      action,
    );
    if (type !== null) {
      findings.push({ operation: 'ALTER COLUMN TYPE', object: `${table}.${name(type[1])}` });
    }
    if (/^SET TABLESPACE\b/i.test(action)) {
      findings.push({ operation: 'SET TABLESPACE', object: table });
    }
    if (/^SET (?:UN)?LOGGED$/i.test(action)) {
      findings.push({ operation: 'SET LOGGED', object: table });
    }
  }
  return findings;
}
