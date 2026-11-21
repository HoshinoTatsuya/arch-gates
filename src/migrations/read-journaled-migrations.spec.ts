import { createHash } from 'node:crypto';
import { join } from 'node:path';

import { fixtureProject } from '../testing/fixture-project';
import { readJournaledMigrations } from './read-journaled-migrations';

/** drizzle-orm библиотеки (devDependency): каталог фикстуры во временном каталоге его не видит. */
const LIBRARY_ROOT = join(__dirname, '..', '..');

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

describe('readJournaledMigrations: миграции так, как их читает мигратор drizzle', () => {
  const second = 'DROP INDEX "i";\n--> statement-breakpoint\nCREATE INDEX "j" ON "t" ("a");\n';
  const project = fixtureProject({
    'migrations/meta/_journal.json': journalOf(['0000_first', '0001_second']),
    'migrations/0000_first.sql': 'CREATE TABLE "t" ("a" int);\n',
    'migrations/0001_second.sql': second,
  });
  afterAll(() => project.cleanup());
  const folder = join(project.root, 'migrations');

  it('теги и порядок журнала, куски по разрывам, sha256 файла и when журнала', () => {
    const migrations = readJournaledMigrations(folder, { drizzleFrom: LIBRARY_ROOT });

    expect(migrations.map((migration) => migration.tag)).toEqual(['0000_first', '0001_second']);
    expect(migrations[1]?.chunks).toEqual(['DROP INDEX "i";\n', '\nCREATE INDEX "j" ON "t" ("a");\n']);
    expect(migrations[1]?.sha256).toBe(createHash('sha256').update(second).digest('hex'));
    expect(migrations.map((migration) => migration.when)).toEqual([1_700_000_000_000, 1_700_000_000_001]);
  });

  it('drizzle-orm разрешается от каталога миграций: где его нет — отказ, а не пустой список', () => {
    expect(() => readJournaledMigrations(folder)).toThrow(/drizzle-orm\/migrator/);
  });
});

/**
 * Поддельный drizzle-orm в каталоге фикстуры: читает журнал так же, как
 * настоящий, но может отдать миграции в обратном порядке — как сделал бы
 * мигратор, читающий журнал не по порядку записей.
 */
const fakeMigrator = (reversed: boolean): string =>
  [
    "const { readFileSync } = require('node:fs');",
    "const { createHash } = require('node:crypto');",
    'exports.readMigrationFiles = ({ migrationsFolder }) => {',
    "  const journal = JSON.parse(readFileSync(migrationsFolder + '/meta/_journal.json', 'utf8'));",
    '  const files = journal.entries.map((entry) => {',
    "    const sql = readFileSync(migrationsFolder + '/' + entry.tag + '.sql', 'utf8');",
    "    return { sql: sql.split('--> statement-breakpoint'), bps: true, folderMillis: entry.when, hash: createHash('sha256').update(sql).digest('hex') };",
    '  });',
    `  return ${reversed ? 'files.reverse()' : 'files'};`,
    '};',
    '',
  ].join('\n');

describe('readJournaledMigrations: тег приписан миграции по позиции, и позиция сверяется', () => {
  const project = fixtureProject({
    'migrations/meta/_journal.json': journalOf(['0000_first', '0001_second']),
    'migrations/0000_first.sql': 'CREATE TABLE "t" ("a" int);\n',
    'migrations/0001_second.sql': 'DROP TABLE "t";\n',
    // Каталог без package.json: drizzle-orm ищется вверх по node_modules.
    'ordered/node_modules/drizzle-orm/package.json': JSON.stringify({ name: 'drizzle-orm' }),
    'ordered/node_modules/drizzle-orm/migrator.js': fakeMigrator(false),
    'ordered/nested/dir/.keep': '',
    'reordered/node_modules/drizzle-orm/package.json': JSON.stringify({ name: 'drizzle-orm' }),
    'reordered/node_modules/drizzle-orm/migrator.js': fakeMigrator(true),
  });
  afterAll(() => project.cleanup());
  const folder = join(project.root, 'migrations');

  it('мигратор в порядке журнала — теги на своих миграциях; drizzleFrom без package.json разрешается вверх', () => {
    const migrations = readJournaledMigrations(folder, {
      drizzleFrom: join(project.root, 'ordered', 'nested', 'dir'),
    });

    expect(migrations.map((migration) => [migration.tag, migration.chunks[0]])).toEqual([
      ['0000_first', 'CREATE TABLE "t" ("a" int);\n'],
      ['0001_second', 'DROP TABLE "t";\n'],
    ]);
  });

  it('мигратор не в порядке журнала — отказ, а не теги чужим SQL', () => {
    expect(() => readJournaledMigrations(folder, { drizzleFrom: join(project.root, 'reordered') })).toThrow(
      /разошлись на позиции 0/,
    );
  });
});
