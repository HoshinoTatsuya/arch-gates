import { join } from 'node:path';

import { fixtureProject } from '../testing/fixture-project';
import { evaluateDestructiveMigrations } from './evaluate-destructive-migrations';

/** drizzle-orm библиотеки (devDependency): каталог фикстуры во временном каталоге его не видит. */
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

/** Причина длиннее порога по умолчанию (60 знаков). */
const REASON = 'Прежняя версия приложения объект не читает и не пишет: замер прода и ревью схемы.';

/**
 * Три миграции, в каждой и разрешённое, и запрещённое:
 *  - 0000: внешний ключ на таблице, созданной в ней же, — аддитивно;
 *  - 0001: два оператора в одном куске (CREATE INDEX и DROP INDEX), DROP
 *    COLUMN, два DO-блока (номера #1 и #2);
 *  - 0002: ограничение на таблице из 0000 — уже существующей, `TRUNCATE` —
 *    незнакомая форма, незакрытый литерал — SQL не разобран.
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
    '-- шапка; точка с запятой в комментарии\nCREATE INDEX "idx_new" ON "a" USING btree ("b_id", "id");\nDROP INDEX "idx_old";',
    'ALTER TABLE "b" DROP COLUMN "legacy";',
    'DO $$ BEGIN IF EXISTS (SELECT 1 FROM "a") THEN RAISE EXCEPTION \'DROP; нельзя\'; END IF; END $$;',
    "DO $$ BEGIN RAISE NOTICE 'второй'; END $$;",
  ].join(BREAK),
  'migrations/0002_existing.sql': [
    'ALTER TABLE "a" ADD CONSTRAINT "a_check" CHECK ("id" IS NOT NULL);',
    'TRUNCATE "b";',
    'COMMENT ON TABLE "a" IS \'не закрыто',
  ].join(BREAK),
};

/**
 * Причина по умолчанию своя у каждой записи: одна фраза у нескольких записей —
 * необъяснённая (0.10.2, `judgeReasons`).
 */
const entry = (
  migration: string,
  operation: string,
  objects: readonly unknown[],
  reason: unknown = `${REASON} Запись: ${migration} · ${operation} · ${objects.map(String).join(', ')}.`,
) => ({
  migration,
  operation,
  objects,
  reason,
});

/** Допущения, покрывающие часть находок: DROP INDEX, DO #1 и ограничение 0002. */
const BASE_ALLOWLIST = [
  entry('0001_contract', 'DROP INDEX', ['idx_old']),
  entry('0001_contract', 'DO', ['#1']),
  entry('0002_existing', 'ADD CONSTRAINT', ['a.a_check']),
];

describe('evaluateDestructiveMigrations: разрушающий DDL — только с причиной', () => {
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

  it('выборка: миграции журнала и операторы всех кусков, включая несколько в одном куске', () => {
    const report = evaluate(BASE_ALLOWLIST);

    expect(report.readFailure).toBeNull();
    expect(report.migrations.map((migration) => migration.tag)).toEqual([
      '0000_init',
      '0001_contract',
      '0002_existing',
    ]);
    // 4 + 5 (CREATE INDEX и DROP INDEX в одном куске) + 2 (незакрытый литерал
    // операторов не даёт).
    expect(report.statementCount).toBe(11);
  });

  it('находки: DO нумеруются в миграции, ограничение на таблице этой миграции — не находка', () => {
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

  it('созданные таблицы не переходят в следующую миграцию: таблица из 0000 в 0002 — существующая', () => {
    const report = evaluate(BASE_ALLOWLIST);
    const objects = report.findings.map((finding) => finding.object);

    expect(objects).toContain('a.a_check');
    expect(objects).not.toContain('a.a_b_fk');
  });

  it('находка без записи — нарушение с подсказкой; находка с записью — нет', () => {
    const report = evaluate(BASE_ALLOWLIST);

    expect(report.missing.map((message) => message.split(' — ')[0])).toEqual([
      '0001_contract · DROP COLUMN · b.legacy',
      '0001_contract · DO · #2',
    ]);
    expect(report.missing[0]).toContain('«ALTER TABLE "b" DROP COLUMN "legacy"»');
    expect(report.missing[0]).toContain(
      'запись в src/architecture/allowlists/destructive-migration-statements.json с причиной',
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

  it('незнакомая форма и неразобранный SQL — unclassified, и allowlist их не покрывает', () => {
    const report = evaluate([...BASE_ALLOWLIST, entry('0002_existing', 'DROP TABLE', ['b'])]);

    expect(report.unclassified).toEqual([
      '0002_existing: форма оператора не известна гейту — «TRUNCATE "b"»',
      "0002_existing: SQL не разобран — незакрытый литерал '…",
    ]);
    expect(report.stale).toEqual(['0002_existing · DROP TABLE · b']);
  });

  it('устаревшая и повторная записи названы; повтор не мешает своей находке', () => {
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

  it('запись не той формы: миграции нет, операция не известна, объектов нет, причина коротка, не объект', () => {
    const report = evaluate([
      entry('0001_contract', 'DROP INDEX', ['idx_old']),
      entry('0009_absent', 'DROP INDEX', ['x']),
      entry('0001_contract', 'DROP EVERYTHING', ['y']),
      entry('0001_contract', 'DROP INDEX', []),
      entry('0001_contract', 'DO', ['#2'], 'так надо'),
      'строка',
      entry('0001_contract', 'DROP COLUMN', [1]),
      { migration: '0001_contract', operation: 'DROP COLUMN', objects: 'b.legacy' },
    ]);

    expect(report.invalid).toEqual([
      '#1: миграции «0009_absent» нет в журнале',
      '#2: операция «DROP EVERYTHING» не известна',
      '#3: пустой список объектов',
      '#4: причина короче 60 знаков',
      '#5: запись не объект',
      '#6: объект не строка',
      '#6: пустой список объектов',
      '#7: поле reason не строка',
      '#7: поле objects не массив',
      '#7: пустой список объектов',
      '#7: причина короче 60 знаков',
    ]);
  });

  it('порог причины задаётся: короткая причина проходит под меньшим порогом и не проходит под умолчанием', () => {
    const allowlist = [entry('0001_contract', 'DO', ['#2'], 'бэкфилл колонки')];

    expect(evaluate(allowlist, { minReasonLength: 10 }).invalid).toEqual([]);
    expect(evaluate(allowlist).invalid).toEqual(['#0: причина короче 60 знаков']);
  });

  it('allowlist не массив — нарушение, а не пустой список', () => {
    expect(evaluate({}).invalid).toEqual(['allowlist не массив записей']);
  });
});

describe('evaluateDestructiveMigrations: выборка, которая выродилась, видна', () => {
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

  it('пустой журнал: ноль миграций и операторов без отказа — потолок держит потребитель', () => {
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
      invalid: ['#0: миграции «0000_init» нет в журнале'],
    });
  });

  it.each([
    ['nojournal', /_journal\.json/],
    ['shapeless', /нет массива entries/],
    ['untagged', /запись 0 без строкового tag/],
    ['fileless', /0000_gone\.sql/],
  ])('журнал не прочитан (%s) — readFailure, а не «миграций нет»', (folder, failure) => {
    const report = evaluate(folder);

    expect(report.readFailure).toMatch(failure);
    expect(report.migrations).toEqual([]);
    expect(report.statementCount).toBe(0);
  });
});

/**
 * Внешний аудит 14.11.2026: два безымянных UNIQUE на одной таблице — два
 * ключа, и запись на один не покрывает второй; ограничение на таблице из
 * `CREATE TABLE … AS` той же миграции — не находка, на таблице прежней
 * миграции — находка.
 */
describe('evaluateDestructiveMigrations: безымянные ограничения и таблица из запроса', () => {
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

  it('запись на u.unique(a) не покрывает u.unique(b); ограничение на таблице из запроса — не находка', () => {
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
