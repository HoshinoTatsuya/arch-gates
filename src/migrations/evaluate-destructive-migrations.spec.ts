import { join } from 'node:path';

import { fixtureProject } from '../testing/fixture-project';
import { evaluateDestructiveMigrations } from './evaluate-destructive-migrations';

/** The library's drizzle-orm (devDependency): a fixture directory in a temporary directory does not see it. */
const LIBRARY_ROOT = join(__dirname, '..', '..');

const BREAK = '\n--> statement-breakpoint\n';

const journalOf = (tags: readonly string[]): string =>
  JSON.stringify({
    version: '7',
    dialect: 'postgresql',
    entries: tags.map((tag, idx) => ({
      idx,
      version: '7',
      when: 1_700_000_000_000 + idx,
      tag,
      breakpoints: true,
    })),
  });

/** A reason longer than the default threshold (60 characters). */
const REASON =
  'The previous version of the application does not read or write the object: production measurement and schema review.';

/**
 * Three migrations, each with both an allowed and a forbidden case:
 *  - 0000: a foreign key on a table created in the same migration — additive;
 *  - 0001: two statements in one chunk (CREATE INDEX and DROP INDEX), DROP
 *    COLUMN, two DO blocks (numbers #1 and #2);
 *  - 0002: a constraint on a table from 0000 — already existing, `TRUNCATE` is
 *    an unknown form, an unclosed literal — the SQL is not parsed.
 */
const MIGRATIONS = {
  'migrations/meta/_journal.json': journalOf(['0000_init', '0001_contract', '0002_existing']),
  'migrations/0000_init.sql': [
    'CREATE TABLE "a" ("id" uuid PRIMARY KEY NOT NULL, "b_id" uuid);',
    'CREATE TABLE "b" ("id" uuid PRIMARY KEY NOT NULL);',
    'ALTER TABLE "a" ADD CONSTRAINT "a_b_fk" FOREIGN KEY ("b_id") REFERENCES "public"."b"("id");',
    'CREATE INDEX "idx_old" ON "a" USING btree ("b_id");',
  ].join(BREAK),
  'migrations/0001_contract.sql': [
    '-- header; a semicolon in a comment\nCREATE INDEX "idx_new" ON "a" USING btree ("b_id", "id");\nDROP INDEX "idx_old";',
    'ALTER TABLE "b" DROP COLUMN "legacy";',
    'DO $$ BEGIN IF EXISTS (SELECT 1 FROM "a") THEN RAISE EXCEPTION \'DROP; forbidden\'; END IF; END $$;',
    "DO $$ BEGIN RAISE NOTICE 'second'; END $$;",
  ].join(BREAK),
  'migrations/0002_existing.sql': [
    'ALTER TABLE "a" ADD CONSTRAINT "a_check" CHECK ("id" IS NOT NULL);',
    'TRUNCATE "b";',
    'COMMENT ON TABLE "a" IS \'not closed',
  ].join(BREAK),
};

/**
 * The default reason is unique to each entry: one phrase on several entries is
 * unexplained (0.10.2, `judgeReasons`).
 */
const entry = (
  migration: string,
  operation: string,
  objects: readonly unknown[],
  reason: unknown = `${REASON} Entry: ${migration} · ${operation} · ${objects.map(String).join(', ')}.`,
) => ({
  migration,
  operation,
  objects,
  reason,
});

/** Allowances covering part of the findings: DROP INDEX, DO #1 and the 0002 constraint. */
const BASE_ALLOWLIST = [
  entry('0001_contract', 'DROP INDEX', ['idx_old']),
  entry('0001_contract', 'DO', ['#1']),
  entry('0002_existing', 'ADD CONSTRAINT', ['a.a_check']),
];

describe('evaluateDestructiveMigrations: destructive DDL only with a reason', () => {
  const project = fixtureProject(MIGRATIONS);
  afterAll(() => project.cleanup());
  const migrationsFolder = join(project.root, 'migrations');
  const evaluate = (allowlist: unknown, extra: { readonly minReasonLength?: number } = {}) =>
    evaluateDestructiveMigrations({
      migrationsFolder,
      allowlist,
      allowlistPath: 'src/architecture/allowlists/destructive-migration-statements.json',
      drizzleFrom: LIBRARY_ROOT,
      ...extra,
    });

  it('sample: journal migrations and statements of all chunks, including several in one chunk', () => {
    const report = evaluate(BASE_ALLOWLIST);

    expect(report.readFailure).toBeNull();
    expect(report.migrations.map((migration) => migration.tag)).toEqual([
      '0000_init',
      '0001_contract',
      '0002_existing',
    ]);
    // 4 + 5 (CREATE INDEX and DROP INDEX in one chunk) + 2 (the unclosed literal
    // yields no statements).
    expect(report.statementCount).toBe(11);
  });

  it('findings: DO blocks are numbered within the migration, a constraint on a table of this migration is not a finding', () => {
    const report = evaluate(BASE_ALLOWLIST);

    expect(
      report.findings.map(({ migration, operation, object }) => `${migration} ${operation} ${object}`),
    ).toEqual([
      '0001_contract DROP INDEX idx_old',
      '0001_contract DROP COLUMN b.legacy',
      '0001_contract DO #1',
      '0001_contract DO #2',
      '0002_existing ADD CONSTRAINT a.a_check',
    ]);
  });

  it('created tables do not carry over to the next migration: a table from 0000 is an existing one in 0002', () => {
    const report = evaluate(BASE_ALLOWLIST);
    const objects = report.findings.map((finding) => finding.object);

    expect(objects).toContain('a.a_check');
    expect(objects).not.toContain('a.a_b_fk');
  });

  it('a finding without an entry is a violation with a hint; a finding with an entry is not', () => {
    const report = evaluate(BASE_ALLOWLIST);

    expect(report.missing.map((message) => message.split(' — ')[0])).toEqual([
      '0001_contract · DROP COLUMN · b.legacy',
      '0001_contract · DO · #2',
    ]);
    expect(report.missing[0]).toContain('"ALTER TABLE "b" DROP COLUMN "legacy""');
    expect(report.missing[0]).toContain(
      'an entry in src/architecture/allowlists/destructive-migration-statements.json with a reason',
    );
    expect(report.allowed).toEqual([
      '0001_contract · DROP INDEX · idx_old',
      '0001_contract · DO · #1',
      '0002_existing · ADD CONSTRAINT · a.a_check',
    ]);
    expect({ stale: report.stale, repeated: report.repeated, invalid: report.invalid }).toEqual({
      stale: [],
      repeated: [],
      invalid: [],
    });
  });

  it('an unknown form and unparsed SQL are unclassified, and the allowlist does not cover them', () => {
    const report = evaluate([...BASE_ALLOWLIST, entry('0002_existing', 'DROP TABLE', ['b'])]);

    expect(report.unclassified).toEqual([
      '0002_existing: statement form is not known to the gate — "TRUNCATE "b""',
      "0002_existing: SQL not parsed — unclosed literal '…",
    ]);
    expect(report.stale).toEqual(['0002_existing · DROP TABLE · b']);
  });

  it('stale and repeated entries are named; a repeat does not hide its own finding', () => {
    const report = evaluate([
      ...BASE_ALLOWLIST,
      entry('0001_contract', 'DROP TABLE', ['ghost']),
      entry('0001_contract', 'DROP INDEX', ['idx_old']),
    ]);

    expect(report.stale).toEqual(['0001_contract · DROP TABLE · ghost']);
    expect(report.repeated).toEqual(['0001_contract · DROP INDEX · idx_old']);
    expect(report.missing.map((message) => message.split(' — ')[0])).toEqual([
      '0001_contract · DROP COLUMN · b.legacy',
      '0001_contract · DO · #2',
    ]);
  });

  it('an entry of the wrong shape: no migration, unknown operation, no objects, short reason, not an object', () => {
    const report = evaluate([
      entry('0001_contract', 'DROP INDEX', ['idx_old']),
      entry('0009_absent', 'DROP INDEX', ['x']),
      entry('0001_contract', 'DROP EVERYTHING', ['y']),
      entry('0001_contract', 'DROP INDEX', []),
      entry('0001_contract', 'DO', ['#2'], 'it has to be so'),
      'a string',
      entry('0001_contract', 'DROP COLUMN', [1]),
      { migration: '0001_contract', operation: 'DROP COLUMN', objects: 'b.legacy' },
    ]);

    expect(report.invalid).toEqual([
      '#1: migration "0009_absent" is not in the journal',
      '#2: operation "DROP EVERYTHING" is not known',
      '#3: empty list of objects',
      '#4: reason is shorter than 60 characters',
      '#5: entry is not an object',
      '#6: object is not a string',
      '#6: empty list of objects',
      '#7: field reason is not a string',
      '#7: field objects is not an array',
      '#7: empty list of objects',
      '#7: reason is shorter than 60 characters',
    ]);
  });

  it('the reason threshold is configurable: a short reason passes under a lower threshold and fails under the default', () => {
    const allowlist = [entry('0001_contract', 'DO', ['#2'], 'column backfill')];

    expect(evaluate(allowlist, { minReasonLength: 10 }).invalid).toEqual([]);
    expect(evaluate(allowlist).invalid).toEqual(['#0: reason is shorter than 60 characters']);
  });

  it('an allowlist that is not an array is a violation, not an empty list', () => {
    expect(evaluate({}).invalid).toEqual(['allowlist is not an array of entries']);
  });
});

describe('evaluateDestructiveMigrations: a degenerate sample is visible', () => {
  const project = fixtureProject({
    'empty/meta/_journal.json': journalOf([]),
    'shapeless/meta/_journal.json': '{}',
    'untagged/meta/_journal.json': JSON.stringify({ entries: [{ idx: 0, when: 1 }] }),
    'fileless/meta/_journal.json': journalOf(['0000_gone']),
    'nojournal/0000_init.sql': 'DROP TABLE "t";',
  });
  afterAll(() => project.cleanup());
  const evaluate = (folder: string, allowlist: unknown = []) =>
    evaluateDestructiveMigrations({
      migrationsFolder: join(project.root, folder),
      allowlist,
      drizzleFrom: LIBRARY_ROOT,
    });

  it('an empty journal: zero migrations and statements without a refusal — the floor is held by the consumer', () => {
    const report = evaluate('empty', [entry('0000_init', 'DROP TABLE', ['t'])]);

    expect(report).toEqual({
      readFailure: null,
      migrations: [],
      statementCount: 0,
      findings: [],
      allowed: ['0000_init · DROP TABLE · t'],
      unclassified: [],
      missing: [],
      stale: ['0000_init · DROP TABLE · t'],
      repeated: [],
      invalid: ['#0: migration "0000_init" is not in the journal'],
    });
  });

  it.each([
    ['nojournal', /_journal\.json/],
    ['shapeless', /no entries array/],
    ['untagged', /entry 0 without a string tag/],
    ['fileless', /0000_gone\.sql/],
  ])('journal not read (%s) is a readFailure, not "no migrations"', (folder, failure) => {
    const report = evaluate(folder);

    expect(report.readFailure).toMatch(failure);
    expect(report.migrations).toEqual([]);
    expect(report.statementCount).toBe(0);
  });
});

/**
 * External audit 14.11.2026: two unnamed UNIQUE constraints on one table are two
 * keys, and an entry for one does not cover the second; a constraint on a table from
 * `CREATE TABLE … AS` of the same migration is not a finding, on a table of an earlier
 * migration it is.
 */
describe('evaluateDestructiveMigrations: unnamed constraints and a table from a query', () => {
  const project = fixtureProject({
    'migrations/meta/_journal.json': journalOf(['0000_init', '0001_unique']),
    'migrations/0000_init.sql': [
      'CREATE TABLE "u" ("a" int, "b" int);',
      'CREATE TABLE "copy" AS SELECT "a" FROM "u";',
      'ALTER TABLE "copy" ADD UNIQUE ("a");',
    ].join(BREAK),
    'migrations/0001_unique.sql': [
      'ALTER TABLE "u" ADD UNIQUE ("a");',
      'ALTER TABLE "u" ADD UNIQUE ("b");',
    ].join(BREAK),
  });
  afterAll(() => project.cleanup());

  it('an entry for u.unique(a) does not cover u.unique(b); a constraint on a table from a query is not a finding', () => {
    const report = evaluateDestructiveMigrations({
      migrationsFolder: join(project.root, 'migrations'),
      allowlist: [entry('0001_unique', 'ADD CONSTRAINT', ['u.unique(a)'])],
      drizzleFrom: LIBRARY_ROOT,
    });

    expect(report.unclassified).toEqual([]);
    expect(report.findings.map(({ migration, object }) => `${migration} ${object}`)).toEqual([
      '0001_unique u.unique(a)',
      '0001_unique u.unique(b)',
    ]);
    expect(report.missing.map((message) => message.split(' — ')[0])).toEqual([
      '0001_unique · ADD CONSTRAINT · u.unique(b)',
    ]);
  });
});
