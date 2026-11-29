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
 * The drizzle migration gate with the allowlist `[{migration, operation, objects, reason}]`
 * — the common course for destructive (`evaluateDestructiveMigrations`) and blocking
 * (`evaluateBlockingMigrations`) DDL: the journal is read by the migrator, chunks
 * are split into statements, `strategy.classify` gives findings or `unclassified`,
 * findings are matched against entries. One course for both gates: a second one, written as a
 * copy, would drift from the first in the entry shape and in messages.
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
  /** Key of a finding and of an allowlist entry. */
  const keyOf = (migration: string, operation: string, object: string): string =>
    `${migration} · ${operation} · ${object}`;

  /** Short statement text for a message. */
  const excerpt = (text: string): string => {
    const limit = DESTRUCTIVE_MIGRATION_DEFAULTS.excerptLength;
    return text.length > limit ? `${text.slice(0, limit - 3)}…` : text;
  };

  /**
   * An allowlist entry brought to shape. A field of the wrong shape is a violation, not a
   * crash: objects are only strings (a non-string object does not become a key).
   * Not an object — null and one violation.
   */
  const readEntry = (
    raw: unknown,
    index: number,
    problems: string[],
  ): DestructiveMigrationAllowlistEntry | null => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      problems.push(`#${index}: entry is not an object`);
      return null;
    }
    const record: Partial<Record<keyof DestructiveMigrationAllowlistEntry, unknown>> = raw;
    const text = (field: 'migration' | 'operation' | 'reason'): string => {
      const value = record[field];
      if (typeof value !== 'string') {
        problems.push(`#${index}: field ${field} is not a string`);
        return '';
      }
      return value;
    };
    const migration = text('migration');
    const operation = text('operation');
    const reason = text('reason');
    if (!Array.isArray(record.objects)) {
      problems.push(`#${index}: field objects is not an array`);
    }
    const rawObjects: readonly unknown[] = Array.isArray(record.objects) ? record.objects : [];
    const objects = rawObjects.filter((object): object is string => typeof object === 'string');
    if (objects.length !== rawObjects.length) {
      problems.push(`#${index}: object is not a string`);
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
    // Tables created earlier in this migration: a constraint on them does not affect
    // the previous version (classifyAlterTableAction).
    const createdTables = new Set<string>();
    for (const chunk of migration.chunks) {
      let statements: SqlStatement[] = [];
      try {
        statements = splitSqlStatements(chunk);
      } catch (error) {
        unclassified.push(`${migration.tag}: SQL not parsed — ${failureText(error)}`);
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
    invalid.push('allowlist is not an array of entries');
  }

  const tags = migrations.map((migration) => migration.tag);
  const operations: readonly string[] = strategy.operations;
  // Reasons longer than the threshold go to the judge of placeholders and duplicates (`judgeReasons`):
  // one phrase on entries of different migrations explains none of them.
  const longReasons: Array<readonly [string, string]> = [];
  const entries = rawEntries.flatMap((raw, index) => {
    const entry = readEntry(raw, index, invalid);
    if (entry === null) {
      return [];
    }
    invalid.push(
      ...(tags.includes(entry.migration)
        ? []
        : [`#${index}: migration "${entry.migration}" is not in the journal`]),
      ...(operations.includes(entry.operation)
        ? []
        : [`#${index}: operation "${entry.operation}" is not known`]),
      ...(entry.objects.length > 0 ? [] : [`#${index}: empty list of objects`]),
      ...(entry.reason.trim().length >= minReasonLength
        ? []
        : [`#${index}: reason is shorter than ${minReasonLength} characters`]),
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
        `${keyOf(finding.migration, finding.operation, finding.object)} — "${finding.statement}". ${strategy.hint(allowlistPath)}`,
    );

  // An entry that matches nothing hides the next violation with the same
  // key.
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
