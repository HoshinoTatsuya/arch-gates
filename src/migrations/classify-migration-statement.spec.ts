import type { MigrationStatementClass } from '../types/migration-statement-class.type';
import { classifyMigrationStatement } from './classify-migration-statement';
import { REVIEWED_MIGRATION_OPERATIONS } from './reviewed-migration-operations.constant';
import { splitSqlStatements } from './split-sql-statements';

/**
 * Классификация одного оператора так, как её делает гейт: разбор, затем класс.
 * `created` — таблицы, созданные раньше в той же миграции (по умолчанию —
 * ни одной: таблица существующая).
 */
const classify = (sql: string, created: ReadonlySet<string> = new Set()): MigrationStatementClass => {
  const statements = splitSqlStatements(sql);
  expect(statements).toHaveLength(1);
  return classifyMigrationStatement(statements[0]?.masked ?? '', created);
};

const additive: MigrationStatementClass = { kind: 'classified', findings: [] };

describe('classifyMigrationStatement: классификация оператора миграции', () => {
  it.each([
    ['CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA public'],
    ['CREATE TYPE "public"."s" AS ENUM(\'A\', \'B\')'],
    ['CREATE TABLE "t" ("id" uuid NOT NULL, CONSTRAINT "PK_t" PRIMARY KEY("id"))'],
    ["COMMENT ON COLUMN public.t.c IS 'текст'"],
    ['ALTER TABLE "t" ADD COLUMN "note" varchar'],
    ['ALTER TABLE "t" ADD COLUMN "flag" boolean DEFAULT false NOT NULL'],
    ['ALTER TABLE "t" ALTER COLUMN "c" DROP NOT NULL'],
    ['ALTER TABLE "t" ALTER COLUMN "c" SET DEFAULT \'x\''],
    ['ALTER TYPE "s" ADD VALUE \'C\''],
    // Новая функция: прежняя версия её не вызывает, существующая уронит
    // миграцию громко.
    [
      'CREATE FUNCTION public.f(domain text) RETURNS text LANGUAGE plpython3u IMMUTABLE AS $f$ return domain $f$',
    ],
    // Сид строк, не трогающий существующие: живая строка остаётся, новая
    // добавляется.
    [
      'INSERT INTO "settings" ("scope", "value", "version") VALUES (\'a\', \'{"x":1}\'::jsonb, 1), (\'b\', \'{}\'::jsonb, 1) ON CONFLICT ("scope") DO NOTHING',
    ],
    [
      'INSERT INTO "h" ("scope", "version") SELECT "scope", "version" FROM "settings" WHERE "version" = 1 ON CONFLICT ("scope", "version") DO NOTHING',
    ],
    ['INSERT INTO public.t (a) VALUES (1) ON CONFLICT DO NOTHING'],
    // Пороги автовакуума, память построения на время транзакции.
    ["SET LOCAL maintenance_work_mem = '256MB'"],
    ['SET LOCAL max_parallel_maintenance_workers TO 0'],
    [
      'ALTER TABLE "items" SET (autovacuum_vacuum_insert_scale_factor = 0.01, autovacuum_vacuum_insert_threshold = 10000)',
    ],
    // Внешний аудит 14.11.2026: формы, которые прежде были незнакомыми.
    // Индекс без блокировки записи; новая процедура, представление, таблица из
    // запроса; проверка ограничения, добавленного NOT VALID.
    ['CREATE INDEX CONCURRENTLY "i" ON "t" USING btree ("a")'],
    ['CREATE INDEX CONCURRENTLY IF NOT EXISTS "i" ON ONLY public.t ("a")'],
    ['CREATE PROCEDURE public.p(x int) LANGUAGE sql AS $$ SELECT x $$'],
    ['CREATE VIEW "v" AS SELECT "a" FROM "t"'],
    ['CREATE VIEW public.v ("a") WITH (security_barrier) AS SELECT 1'],
    ['CREATE MATERIALIZED VIEW "mv" AS SELECT "a" FROM "t" WITH NO DATA'],
    ['CREATE TABLE "copy" AS SELECT * FROM "t" WHERE "a" > 0'],
    ['CREATE TABLE "copy" ("a") AS TABLE "t"'],
    ['ALTER TABLE "t" VALIDATE CONSTRAINT "chk_c"'],
  ])('аддитивно: %s', (sql) => {
    expect(classify(sql)).toEqual(additive);
  });

  it.each([
    ['DROP TABLE IF EXISTS "legacy_a", public.legacy_b CASCADE', 'DROP TABLE', ['legacy_a', 'legacy_b']],
    ['DROP TYPE IF EXISTS "legacy_kind_enum"', 'DROP TYPE', ['legacy_kind_enum']],
    ['DROP INDEX "IDX_A"', 'DROP INDEX', ['IDX_A']],
    ['ALTER TABLE "items" DROP COLUMN IF EXISTS "legacy_note"', 'DROP COLUMN', ['items.legacy_note']],
    ['ALTER TABLE items DROP legacy', 'DROP COLUMN', ['items.legacy']],
    [
      'ALTER TABLE "host" DROP CONSTRAINT "UQ_host_domain_projectId"',
      'DROP CONSTRAINT',
      ['host.UQ_host_domain_projectId'],
    ],
    ['ALTER TABLE "t" ALTER COLUMN "c" TYPE text', 'ALTER COLUMN TYPE', ['t.c']],
    [
      'ALTER TABLE "t" ALTER COLUMN "c" SET DATA TYPE timestamp with time zone USING "c" AT TIME ZONE \'Europe/Moscow\'',
      'ALTER COLUMN TYPE',
      ['t.c'],
    ],
    ['ALTER TABLE "t" ALTER COLUMN "c" SET NOT NULL', 'SET NOT NULL', ['t.c']],
    ['ALTER TABLE "t" ALTER COLUMN "c" DROP DEFAULT', 'DROP DEFAULT', ['t.c']],
    ['ALTER TABLE "t" ADD COLUMN "c" integer NOT NULL', 'ADD COLUMN NOT NULL', ['t.c']],
    ['ALTER TABLE "t" RENAME COLUMN "a" TO "b"', 'RENAME', ['t.a']],
    ['ALTER TABLE "t" RENAME CONSTRAINT "a" TO "b"', 'RENAME', ['t.a']],
    ['ALTER TABLE "t" RENAME TO "u"', 'RENAME', ['t']],
    ['ALTER INDEX "i" RENAME TO "j"', 'RENAME', ['i']],
    ["DO $$ BEGIN RAISE NOTICE 'x'; END $$", 'DO', ['']],
    // Многострочный заголовок, тело в $function$ (форма baseline-миграции,
    // снятой с живой базы).
    [
      'CREATE OR REPLACE FUNCTION public.to_punycode(domain text)\n RETURNS text\n LANGUAGE plpython3u\n IMMUTABLE PARALLEL SAFE STRICT\nAS $function$\n  return domain; -- DROP TABLE x;\n$function$',
      'REPLACE FUNCTION',
      ['to_punycode'],
    ],
    [
      'CREATE OR REPLACE FUNCTION "Mixed"(x int) RETURNS int LANGUAGE sql AS $$ SELECT x $$',
      'REPLACE FUNCTION',
      ['Mixed'],
    ],
    // Внешний аудит 14.11.2026.
    ['CREATE OR REPLACE PROCEDURE p() LANGUAGE sql AS $$ SELECT 1 $$', 'REPLACE PROCEDURE', ['p']],
    ['DROP FUNCTION f(integer)', 'DROP FUNCTION', ['f']],
    ['DROP FUNCTION IF EXISTS public.f(int, text), "G"() CASCADE', 'DROP FUNCTION', ['f', 'G']],
    ['DROP FUNCTION f', 'DROP FUNCTION', ['f']],
    ['DROP PROCEDURE IF EXISTS "p"(int)', 'DROP PROCEDURE', ['p']],
    ['CREATE OR REPLACE VIEW public.v AS SELECT 2', 'REPLACE VIEW', ['v']],
    ['DROP INDEX CONCURRENTLY "IDX_A"', 'DROP INDEX', ['IDX_A']],
    ['DROP INDEX CONCURRENTLY IF EXISTS "i", "j"', 'DROP INDEX', ['i', 'j']],
    // Индекс с именем concurrently — имя, а не ключевое слово.
    ['DROP INDEX concurrently', 'DROP INDEX', ['concurrently']],
  ])('требует причины: %s', (sql, operation, objects) => {
    expect(classify(sql)).toEqual({
      kind: 'classified',
      findings: objects.map((object) => ({ operation, object })),
    });
  });

  it.each([
    'TABLE',
    'TYPE',
    'INDEX',
    'VIEW',
    'MATERIALIZED VIEW',
    'SEQUENCE',
    'EXTENSION',
    'SCHEMA',
    'DOMAIN',
  ])('DROP %s — операция из закрытого списка, а не произвольная строка', (kind) => {
    const verdict = classify(`DROP ${kind} "x"`);
    const operations: readonly string[] = REVIEWED_MIGRATION_OPERATIONS;

    expect(verdict).toEqual({ kind: 'classified', findings: [{ operation: `DROP ${kind}`, object: 'x' }] });
    expect(operations).toContain(`DROP ${kind}`);
  });

  it.each([
    ['DROP FUNCTION f(int)', 'DROP FUNCTION'],
    ['DROP PROCEDURE p()', 'DROP PROCEDURE'],
    ['CREATE OR REPLACE PROCEDURE p() LANGUAGE sql AS $$ SELECT 1 $$', 'REPLACE PROCEDURE'],
    ['CREATE OR REPLACE VIEW v AS SELECT 1', 'REPLACE VIEW'],
  ])('%s — операция из закрытого списка: запись allowlist с ней не invalid', (sql, operation) => {
    const operations: readonly string[] = REVIEWED_MIGRATION_OPERATIONS;
    const verdict = classify(sql);

    expect(verdict.kind === 'classified' ? verdict.findings.map((finding) => finding.operation) : []).toEqual(
      [operation],
    );
    expect(operations).toContain(operation);
  });

  describe('ADD CONSTRAINT: на новой таблице аддитивно, на существующей — сужение', () => {
    // Таблица, созданная раньше в той же миграции (внешний ключ — отдельным
    // оператором после CREATE TABLE).
    const created = new Set(['t']);

    it.each([
      [
        'ALTER TABLE "t" ADD CONSTRAINT "FK_x" FOREIGN KEY ("h") REFERENCES "public"."h"("id") ON DELETE cascade',
      ],
      ['ALTER TABLE "t" ADD CONSTRAINT "chk_c" CHECK ("t"."c" IS NOT NULL)'],
      ['ALTER TABLE public.t ADD UNIQUE ("a", "b")'],
      ['CREATE UNIQUE INDEX "uq" ON "t" USING btree ("a",md5("b")) WHERE "t"."deleted_at" IS NULL'],
      ['CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "uq" ON ONLY public.t ("a")'],
    ])('новая таблица — аддитивно: %s', (sql) => {
      expect(classify(sql, created)).toEqual(additive);
    });

    /**
     * Эти формы легко принять за аддитивные на любой таблице (`ON DELETE
     * cascade` в том числе); вердикт строгий.
     */
    /**
     * Аудит 15.11.2026: уникальный индекс на существующей таблице считался
     * аддитивным, а `ADD CONSTRAINT UNIQUE` — находкой: две записи одного
     * сужения с разными вердиктами.
     */
    it.each([
      ['CREATE UNIQUE INDEX "uq" ON "t" USING btree ("a",md5("b")) WHERE "t"."deleted_at" IS NULL', ['t.uq']],
      ['CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "uq" ON ONLY public.t ("a")', ['t.uq']],
    ])('уникальный индекс на существующей таблице — находка CREATE UNIQUE INDEX: %s', (sql, objects) => {
      expect(classify(sql)).toEqual({
        kind: 'classified',
        findings: objects.map((object) => ({ operation: 'CREATE UNIQUE INDEX', object })),
      });
      expect(REVIEWED_MIGRATION_OPERATIONS as readonly string[]).toContain('CREATE UNIQUE INDEX');
    });

    it.each([
      // Эквивалент SET NOT NULL — сужение без записи о причине было бы дырой.
      ['ALTER TABLE "t" ADD CONSTRAINT "chk_c" CHECK ("t"."c" IS NOT NULL)', ['t.chk_c']],
      ['ALTER TABLE "t" ADD CONSTRAINT "chk_c" CHECK ("c" > 0) NOT VALID', ['t.chk_c']],
      [
        'ALTER TABLE "t" ADD CONSTRAINT "FK_x" FOREIGN KEY ("h") REFERENCES "public"."h"("id") ON DELETE cascade',
        ['t.FK_x'],
      ],
      [
        'ALTER TABLE "t" ADD CONSTRAINT "FK_x" FOREIGN KEY ("h") REFERENCES "public"."h"("id") NOT VALID',
        ['t.FK_x'],
      ],
      ['ALTER TABLE "t" ADD CONSTRAINT "uq_a" UNIQUE ("a")', ['t.uq_a']],
      ['ALTER TABLE "t" ADD PRIMARY KEY ("id")', ['t.primary_key']],
      ['ALTER TABLE "t" ADD CHECK ("c" <> \'\')', ['t.check("c" <> \'\')']],
      // Повышение уникального индекса до ключа: колонки становятся NOT NULL
      // под ACCESS EXCLUSIVE — находка, а не «индекс уже был».
      ['ALTER TABLE "t" ADD PRIMARY KEY USING INDEX "uq_id"', ['t.primary_key']],
      ['ALTER TABLE "t" ADD CONSTRAINT "t_pk" PRIMARY KEY USING INDEX "uq_id"', ['t.t_pk']],
      // Ограничение в определении новой колонки (внешний аудит 14.11.2026).
      [
        'ALTER TABLE "t" ADD COLUMN "user_id" uuid REFERENCES "public"."users"("id")',
        ['t.foreign_key(user_id)'],
      ],
      [
        'ALTER TABLE "t" ADD COLUMN "user_id" uuid CONSTRAINT "fk_user" REFERENCES "users"("id") ON DELETE cascade',
        ['t.fk_user'],
      ],
      ['ALTER TABLE "t" ADD COLUMN "code" text UNIQUE', ['t.unique(code)']],
      ['ALTER TABLE "t" ADD COLUMN "n" int DEFAULT 0 CHECK ("n" >= 0)', ['t.check("n" >= 0)']],
      ['ALTER TABLE "t" ADD COLUMN "id" uuid DEFAULT gen_random_uuid() PRIMARY KEY', ['t.primary_key']],
    ])('существующая таблица — требует причины: %s', (sql, objects) => {
      expect(classify(sql)).toEqual({
        kind: 'classified',
        findings: objects.map((object) => ({ operation: 'ADD CONSTRAINT', object })),
      });
    });

    it('ограничение в новой колонке рядом с NOT NULL без DEFAULT — обе находки', () => {
      expect(classify('ALTER TABLE "t" ADD COLUMN "c" int NOT NULL UNIQUE')).toEqual({
        kind: 'classified',
        findings: [
          { operation: 'ADD COLUMN NOT NULL', object: 't.c' },
          { operation: 'ADD CONSTRAINT', object: 't.unique(c)' },
        ],
      });
    });

    it('ограничение в новой колонке на таблице этой же миграции — аддитивно; колонка без ограничения — тоже', () => {
      expect(classify('ALTER TABLE "t" ADD COLUMN "user_id" uuid REFERENCES "users"("id")', created)).toEqual(
        additive,
      );
      expect(classify('ALTER TABLE "t" ADD COLUMN "unique_code" text')).toEqual(additive);
    });

    /**
     * Безымянные ограничения одного вида на одной таблице — разные ключи
     * allowlist: прежде оба назывались `t.unique`, и одна запись покрывала оба.
     */
    it.each([
      [
        'ALTER TABLE "t" ADD UNIQUE ("a")',
        'ALTER TABLE "t" ADD UNIQUE ("b", c)',
        't.unique(a)',
        't.unique(b,c)',
      ],
      [
        'ALTER TABLE "t" ADD FOREIGN KEY ("a") REFERENCES "u"("id")',
        'ALTER TABLE "t" ADD FOREIGN KEY ("b") REFERENCES "u"("id")',
        't.foreign_key(a)',
        't.foreign_key(b)',
      ],
      [
        'ALTER TABLE "t" ADD CHECK ("a" > 0)',
        'ALTER TABLE "t" ADD CHECK ("b" > 0)',
        't.check("a" > 0)',
        't.check("b" > 0)',
      ],
      [
        'ALTER TABLE "t" ADD EXCLUDE USING gist ("r" WITH &&)',
        'ALTER TABLE "t" ADD EXCLUDE USING gist ("s" WITH &&)',
        't.exclude("r" WITH &&)',
        't.exclude("s" WITH &&)',
      ],
      [
        'ALTER TABLE "t" ADD UNIQUE NULLS NOT DISTINCT ("a")',
        'ALTER TABLE "t" ADD UNIQUE USING INDEX "uq_b"',
        't.unique(a)',
        't.unique(using index uq_b)',
      ],
    ])('безымянные: %s и %s — разные ключи', (first, second, firstObject, secondObject) => {
      const objectOf = (sql: string): string[] => {
        const verdict = classify(sql);
        return verdict.kind === 'classified' ? verdict.findings.map((finding) => finding.object) : [];
      };

      expect(firstObject).not.toBe(secondObject);
      expect(objectOf(first)).toEqual([firstObject]);
      expect(objectOf(second)).toEqual([secondObject]);
    });

    it('безымянное ограничение, чей список не разобран, — unclassified, а не похожее имя', () => {
      expect(classify('ALTER TABLE "t" ADD UNIQUE (lower("a"))').kind).toBe('unclassified');
      expect(classify('ALTER TABLE "t" ADD COLUMN "c" int CHECK').kind).toBe('unclassified');
    });

    it('новая таблица — только своя: ограничение на другой таблице той же миграции — находка', () => {
      expect(classify('ALTER TABLE "u" ADD CONSTRAINT "chk" CHECK ("c" > 0)', created)).toEqual({
        kind: 'classified',
        findings: [{ operation: 'ADD CONSTRAINT', object: 'u.chk' }],
      });
    });

    it('без набора созданных таблиц таблица считается существующей', () => {
      expect(classifyMigrationStatement('ALTER TABLE "t" ADD CONSTRAINT "uq_a" UNIQUE ("a")')).toEqual({
        kind: 'classified',
        findings: [{ operation: 'ADD CONSTRAINT', object: 't.uq_a' }],
      });
    });
  });

  it('все действия одного ALTER TABLE учитываются, а не первое', () => {
    expect(
      classify('ALTER TABLE "t" ADD COLUMN "n" text, ALTER COLUMN "a" SET DATA TYPE text, DROP COLUMN "b"'),
    ).toEqual({
      kind: 'classified',
      findings: [
        { operation: 'ALTER COLUMN TYPE', object: 't.a' },
        { operation: 'DROP COLUMN', object: 't.b' },
      ],
    });
  });

  /**
   * Удаление строк (например, перенос записей в архив). Незнакомой формой
   * `DELETE FROM` и `WITH … DELETE` не выразить в allowlist; находка с
   * причиной — тоже отказ без записи, но выразимый.
   */
  it.each([
    ['DELETE FROM "t"', ['t']],
    ['DELETE FROM ONLY public."T" WHERE "id" = 1', ['T']],
    ['DELETE FROM public.found_links fl USING pairs p WHERE fl.id = p.id', ['found_links']],
    [
      'WITH gone AS (DELETE FROM "t" RETURNING "id") INSERT INTO "u" ("id") SELECT "id" FROM gone ON CONFLICT DO NOTHING',
      ['t'],
    ],
    [
      'WITH a AS (DELETE FROM "t" RETURNING "id"), b AS (DELETE FROM "v" RETURNING "id") INSERT INTO "u" ("id") SELECT "id" FROM a',
      ['t', 'v'],
    ],
  ])('удаление строк — DELETE с причиной, по таблице: %s', (sql, tables) => {
    expect(classify(sql)).toEqual({
      kind: 'classified',
      findings: tables.map((object) => ({ operation: 'DELETE', object })),
    });
  });

  it.each([
    ['TRUNCATE "t"'],
    ['UPDATE "t" SET "c" = 1'],
    ['ALTER TABLE "t" SET SCHEMA archive'],
    ['ALTER TABLE "t" ADD COLUMN "n" text, SET SCHEMA archive'],
    // ALTER FUNCTION меняет свойства живой функции (IMMUTABLE, владелец) —
    // форма, которую гейт не различает, а не «безопасно». Соседи DROP
    // FUNCTION той же грамматики — тоже незнакомые.
    ['ALTER FUNCTION f(text) IMMUTABLE'],
    ['ALTER PROCEDURE p() SECURITY DEFINER'],
    ['DROP ROUTINE r(int)'],
    ['DROP AGGREGATE a(int)'],
    ['DROP FUNCTION f('],
    // Запрос, исполняемый при создании, пишет в живые строки; EXECUTE вместо
    // запроса.
    ['CREATE TABLE "n" AS WITH x AS (UPDATE "t" SET "a" = 1 RETURNING "a") SELECT "a" FROM x'],
    ['CREATE MATERIALIZED VIEW "mv" AS WITH x AS (DELETE FROM "t" RETURNING "id") SELECT "id" FROM x'],
    ['CREATE TABLE "n" AS EXECUTE prepared'],
    // CONCURRENTLY бывает только у индекса; имя индекса со схемой Postgres
    // не примет; перестройка индекса — не создание.
    ['DROP TABLE CONCURRENTLY "x"'],
    ['CREATE INDEX s.i ON t (a)'],
    ['REINDEX INDEX CONCURRENTLY "i"'],
    // Соседи VALIDATE CONSTRAINT: меняют поведение ограничения, а не проверяют.
    ['ALTER TABLE "t" ALTER CONSTRAINT "fk" DEFERRABLE'],
    ['GRANT SELECT ON "t" TO reader'],
    // Перезапись живых строк и вставка, которая роняет миграцию на занятом
    // ключе, — не «сид».
    ['INSERT INTO "settings" ("scope") VALUES (\'a\') ON CONFLICT ("scope") DO UPDATE SET "version" = 2'],
    ['INSERT INTO "settings" ("scope") VALUES (\'a\')'],
    // SET вне транзакции и параметры вне закрытого списка.
    ["SET maintenance_work_mem = '256MB'"],
    ['SET LOCAL session_replication_role = replica'],
    ["SET LOCAL search_path = ''"],
    // Параметры хранения, кроме порогов автовакуума.
    ['ALTER TABLE "t" SET (fillfactor = 50)'],
    ['ALTER TABLE "t" SET (autovacuum_enabled = false, fillfactor = 50)'],
    ['ALTER TABLE "t" SET (autovacuum_enabled = 0)'],
    ['ALTER TABLE "t" SET (autovacuum_vacuum_threshold = 1, autovacuum_enabled = 0)'],
    // CTE с перезаписью живых строк и CTE без удаления.
    ['WITH x AS (UPDATE "t" SET "c" = 1 RETURNING "id") INSERT INTO "u" ("id") SELECT "id" FROM x'],
    ['WITH x AS (SELECT 1) SELECT * FROM x'],
    // Удаление рядом с перезаписью: DELETE разобран, но UPDATE обязан сделать
    // оператор незнакомым целиком, а не пройти вместе с ним.
    [
      'WITH a AS (DELETE FROM "t" RETURNING "id"), b AS (UPDATE "v" SET "c" = 1 RETURNING "id") INSERT INTO "u" ("id") SELECT "id" FROM a',
    ],
    [
      'WITH gone AS (DELETE FROM "t" RETURNING "id") INSERT INTO "u" ("id") SELECT "id" FROM gone ON CONFLICT ("id") DO UPDATE SET "id" = 1',
    ],
  ])('незнакомая форма — unclassified, а не «безопасно»: %s', (sql) => {
    expect(classify(sql).kind).toBe('unclassified');
  });
});
