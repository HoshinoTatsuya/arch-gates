import { createHash } from 'node:crypto';
import { join } from 'node:path';

import { fixtureProject } from '../testing/fixture-project';
import { readJournaledMigrations } from './read-journaled-migrations';

/** The library's drizzle-orm (devDependency): a fixture directory in a temporary directory does not see it. */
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

describe('readJournaledMigrations: migrations as the drizzle migrator reads them', () => {
  const second = 'DROP INDEX "i";\n--> statement-breakpoint\nCREATE INDEX "j" ON "t" ("a");\n';
  const project = fixtureProject({
    'migrations/meta/_journal.json': journalOf(['0000_first', '0001_second']),
    'migrations/0000_first.sql': 'CREATE TABLE "t" ("a" int);\n',
    'migrations/0001_second.sql': second,
  });
  afterAll(() => project.cleanup());
  const folder = join(project.root, 'migrations');

  it('tags and journal order, chunks by breakpoints, file sha256 and journal when', () => {
    const migrations = readJournaledMigrations(folder, { drizzleFrom: LIBRARY_ROOT });

    expect(migrations.map((migration) => migration.tag)).toEqual(['0000_first', '0001_second']);
    expect(migrations[1]?.chunks).toEqual(['DROP INDEX "i";\n', '\nCREATE INDEX "j" ON "t" ("a");\n']);
    expect(migrations[1]?.sha256).toBe(createHash('sha256').update(second).digest('hex'));
    expect(migrations.map((migration) => migration.when)).toEqual([1_700_000_000_000, 1_700_000_000_001]);
  });

  it('drizzle-orm resolves from the migrations directory: where it is absent — a refusal, not an empty list', () => {
    expect(() => readJournaledMigrations(folder)).toThrow(/drizzle-orm\/migrator/);
  });
});

/**
 * A fake drizzle-orm in the fixture directory: reads the journal the same way as
 * the real one, but can return migrations in reverse order — as a migrator
 * reading the journal out of entry order would.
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

describe('readJournaledMigrations: the tag is attributed to a migration by position, and the position is checked', () => {
  const project = fixtureProject({
    'migrations/meta/_journal.json': journalOf(['0000_first', '0001_second']),
    'migrations/0000_first.sql': 'CREATE TABLE "t" ("a" int);\n',
    'migrations/0001_second.sql': 'DROP TABLE "t";\n',
    // A directory without package.json: drizzle-orm is looked up upwards through node_modules.
    'ordered/node_modules/drizzle-orm/package.json': JSON.stringify({ name: 'drizzle-orm' }),
    'ordered/node_modules/drizzle-orm/migrator.js': fakeMigrator(false),
    'ordered/nested/dir/.keep': '',
    'reordered/node_modules/drizzle-orm/package.json': JSON.stringify({ name: 'drizzle-orm' }),
    'reordered/node_modules/drizzle-orm/migrator.js': fakeMigrator(true),
  });
  afterAll(() => project.cleanup());
  const folder = join(project.root, 'migrations');

  it('a migrator in journal order — tags on their own migrations; drizzleFrom without package.json resolves upwards', () => {
    const migrations = readJournaledMigrations(folder, {
      drizzleFrom: join(project.root, 'ordered', 'nested', 'dir'),
    });

    expect(migrations.map((migration) => [migration.tag, migration.chunks[0]])).toEqual([
      ['0000_first', 'CREATE TABLE "t" ("a" int);\n'],
      ['0001_second', 'DROP TABLE "t";\n'],
    ]);
  });

  it('a migrator out of journal order is a refusal, not tags on other SQL', () => {
    expect(() => readJournaledMigrations(folder, { drizzleFrom: join(project.root, 'reordered') })).toThrow(
      /diverged at position 0/,
    );
  });
});
