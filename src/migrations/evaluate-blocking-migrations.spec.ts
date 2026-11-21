import { join } from 'node:path';

import { fixtureProject } from '../testing/fixture-project';
import { classifyBlockingStatement } from './classify-blocking-statement';
import { evaluateBlockingMigrations } from './evaluate-blocking-migrations';
import { splitSqlStatements } from './split-sql-statements';

const LIBRARY_ROOT = join(__dirname, '..', '..');
const BREAK = '\n--> statement-breakpoint\n';

const blocking = (sql: string, created: ReadonlySet<string> = new Set()) => {
  const proofs = { checks: new Map<string, string>(), notNull: new Set<string>() };
  return splitSqlStatements(sql).flatMap((statement) =>
    classifyBlockingStatement(statement.masked, created, proofs).map(
      (finding) => `${finding.operation} ${finding.object}`,
    ),
  );
};

/**
 * Аудит 15.11.2026: всё это гейт разрушающего DDL считает аддитивным, а запись
 * в таблицу стоит на всё время построения или переписи. Рядом — безопасная
 * форма той же грамматики: без неё снятие проверки ничего бы не изменило.
 */
describe('classifyBlockingStatement: блокирующие формы и их безопасные соседи', () => {
  it.each([
    ['CREATE INDEX "i" ON "t" ("a")', ['CREATE INDEX t.i']],
    ['CREATE UNIQUE INDEX IF NOT EXISTS "u" ON public.t USING btree ("a")', ['CREATE INDEX t.u']],
    ['CREATE INDEX ON "t" ("a")', ['CREATE INDEX t.(без имени)']],
    ['CREATE INDEX CONCURRENTLY "i" ON "t" ("a")', []],
    ['REINDEX TABLE "t"', ['REINDEX t']],
    ['REINDEX TABLE CONCURRENTLY "t"', []],
    ['REFRESH MATERIALIZED VIEW "mv"', ['REFRESH MATERIALIZED VIEW mv']],
    ['REFRESH MATERIALIZED VIEW CONCURRENTLY "mv"', []],
    ['VACUUM FULL "t"', ['VACUUM FULL t']],
    ['VACUUM (ANALYZE) "t"', []],
    ['CLUSTER "t" USING "i"', ['CLUSTER t']],
    ['LOCK TABLE "t" IN ACCESS EXCLUSIVE MODE', ['LOCK TABLE t']],
    [
      'ALTER TABLE "t" ADD COLUMN "c" timestamptz DEFAULT clock_timestamp() NOT NULL',
      ['ADD COLUMN VOLATILE DEFAULT t.c'],
    ],
    ['ALTER TABLE "t" ADD COLUMN "c" uuid DEFAULT gen_random_uuid()', ['ADD COLUMN VOLATILE DEFAULT t.c']],
    ['ALTER TABLE "t" ADD COLUMN "n" bigserial', ['ADD COLUMN VOLATILE DEFAULT t.n']],
    ['ALTER TABLE "t" ADD COLUMN "c" timestamptz DEFAULT now() NOT NULL', []],
    ['ALTER TABLE "t" ADD COLUMN "c" boolean DEFAULT false', []],
    [
      'ALTER TABLE "t" ADD COLUMN "s" text GENERATED ALWAYS AS (lower("a")) STORED',
      ['ADD COLUMN STORED GENERATED t.s'],
    ],
    ['ALTER TABLE "t" ADD CONSTRAINT "fk" FOREIGN KEY ("b") REFERENCES "b"("id")', ['ADD FOREIGN KEY t.fk']],
    ['ALTER TABLE "t" ADD CONSTRAINT "fk" FOREIGN KEY ("b") REFERENCES "b"("id") NOT VALID', []],
    ['ALTER TABLE "t" ADD CONSTRAINT "chk" CHECK ("a" > 0)', ['ADD CHECK t.chk']],
    ['ALTER TABLE "t" ADD CONSTRAINT "chk" CHECK ("a" > 0) NOT VALID', []],
    ['ALTER TABLE "t" ADD CONSTRAINT "uq" UNIQUE ("a")', ['ADD UNIQUE t.uq']],
    ['ALTER TABLE "t" ADD CONSTRAINT "uq" UNIQUE USING INDEX "uq_idx"', []],
    ['ALTER TABLE "t" ADD PRIMARY KEY ("id")', ['ADD PRIMARY KEY t.primary key']],
    ['ALTER TABLE "t" ADD COLUMN "u" text UNIQUE', ['ADD UNIQUE t.u']],
    ['ALTER TABLE "t" ALTER COLUMN "a" SET NOT NULL', ['SET NOT NULL t.a']],
    ['ALTER TABLE "t" ALTER COLUMN "a" TYPE bigint', ['ALTER COLUMN TYPE t.a']],
    ['ALTER TABLE "t" SET TABLESPACE fast', ['SET TABLESPACE t']],
    ['ALTER TABLE "t" SET UNLOGGED', ['SET LOGGED t']],
    ['ALTER TABLE "t" ALTER COLUMN "a" SET DEFAULT 1', []],
  ])('%s', (sql, findings) => {
    expect(blocking(sql)).toEqual(findings);
  });

  it('на таблице, созданной той же миграцией, блокировать некого', () => {
    expect(
      blocking(
        'CREATE INDEX "i" ON "t" ("a");ALTER TABLE "t" ADD CONSTRAINT "fk" FOREIGN KEY ("b") REFERENCES "b"("id"), ALTER COLUMN "a" SET NOT NULL',
        new Set(['t']),
      ),
    ).toEqual([]);
  });

  it('SET NOT NULL после проверенного CHECK (col IS NOT NULL) — без просмотра; до VALIDATE — с просмотром', () => {
    expect(
      blocking(
        [
          'ALTER TABLE "t" ADD CONSTRAINT "nn" CHECK ("a" IS NOT NULL) NOT VALID',
          'ALTER TABLE "t" ALTER COLUMN "a" SET NOT NULL',
          'ALTER TABLE "t" VALIDATE CONSTRAINT "nn"',
          'ALTER TABLE "t" ALTER COLUMN "a" SET NOT NULL',
          'ALTER TABLE "t" ALTER COLUMN "b" SET NOT NULL',
        ].join(';'),
      ),
    ).toEqual(['SET NOT NULL t.a', 'SET NOT NULL t.b']);
  });
});

describe('evaluateBlockingMigrations: журнал, allowlist, доказательство через миграции', () => {
  // Честная общая причина двух записей (одна таблица, один замер) — явной группой:
  // без метки одна фраза у двух записей необъяснённая (0.10.2).
  const REASON =
    '[группа справочник-t] Таблица справочника: 40 строк по замеру прода 15.11.2026, блокировка — миллисекунды.';
  const project = fixtureProject({
    'migrations/meta/_journal.json': JSON.stringify({
      version: '7',
      dialect: 'postgresql',
      entries: ['0000_init', '0001_index', '0002_not_null'].map((tag, idx) => ({
        idx,
        version: '7',
        when: 1_700_000_000_000 + idx,
        tag,
        breakpoints: true,
      })),
    }),
    'migrations/0000_init.sql': [
      'CREATE TABLE "t" ("id" uuid, "a" int);',
      'CREATE INDEX "i0" ON "t" ("a");',
    ].join(BREAK),
    'migrations/0001_index.sql': [
      'CREATE INDEX "i1" ON "t" ("a");',
      'ALTER TABLE "t" ADD CONSTRAINT "nn" CHECK ("a" IS NOT NULL) NOT VALID;',
    ].join(BREAK),
    'migrations/0002_not_null.sql': [
      'ALTER TABLE "t" VALIDATE CONSTRAINT "nn";',
      'ALTER TABLE "t" ALTER COLUMN "a" SET NOT NULL;',
      'ALTER TABLE "t" ALTER COLUMN "id" SET NOT NULL;',
    ].join(BREAK),
  });
  afterAll(() => project.cleanup());
  const evaluate = (allowlist: unknown) =>
    evaluateBlockingMigrations({
      migrationsFolder: join(project.root, 'migrations'),
      allowlist,
      drizzleFrom: LIBRARY_ROOT,
    });

  it('находки — по миграциям; доказательство из прежней миграции снимает SET NOT NULL', () => {
    const report = evaluate([]);
    expect(report.readFailure).toBeNull();
    expect(report.statementCount).toBe(7);
    expect(
      report.findings.map((finding) => `${finding.migration} ${finding.operation} ${finding.object}`),
    ).toEqual(['0001_index CREATE INDEX t.i1', '0002_not_null SET NOT NULL t.id']);
    expect(report.missing).toHaveLength(2);
    expect(report.missing[0]).toMatch(/держит блокировку таблицы/);
  });

  it('запись с причиной покрывает находку; неизвестная операция и короткая причина — invalid; лишняя — stale', () => {
    const report = evaluate([
      { migration: '0001_index', operation: 'CREATE INDEX', objects: ['t.i1'], reason: REASON },
      { migration: '0002_not_null', operation: 'SET NOT NULL', objects: ['t.id', 't.a'], reason: REASON },
      { migration: '0002_not_null', operation: 'DROP TABLE', objects: ['t'], reason: 'коротко' },
    ]);
    expect(report.missing).toEqual([]);
    expect(report.stale).toEqual(['0002_not_null · SET NOT NULL · t.a', '0002_not_null · DROP TABLE · t']);
    expect(report.invalid).toEqual(['#2: операция «DROP TABLE» не известна', '#2: причина короче 60 знаков']);
  });
});
