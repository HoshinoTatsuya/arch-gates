import { createHash } from 'node:crypto';
import { chmodSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { fixtureProject } from '../testing/fixture-project';
import { evaluateBlockingMigrations } from './evaluate-blocking-migrations';
import { evaluateDestructiveMigrations } from './evaluate-destructive-migrations';
import { readJournaledMigrations } from './read-journaled-migrations';
import { readMigrationFilesFrom } from './read-migration-files-from';

/** The library's drizzle-orm 0.45 (root devDependency). */
const LIBRARY_ROOT = join(__dirname, '..', '..');
/** drizzle-orm 1.0 (workspace package test-deps/drizzle-1): its migrator reads the folder layout. */
const DRIZZLE_1 = join(LIBRARY_ROOT, 'test-deps', 'drizzle-1');
/** A directory written by `drizzle-kit generate` 1.0.0-rc.6, committed byte for byte. */
const GENERATED = join(__dirname, 'fixtures', 'drizzle-kit-1.0.0-rc.6');
const FIRST = '20261129125359_first';
const SECOND = '20261129125412_second';

/** The generated directory as a fixture map under `prefix`, so a case can add one entry next to it. */
const generatedAt = (prefix: string): Record<string, string> =>
  Object.fromEntries(
    readdirSync(GENERATED).flatMap((folder) =>
      readdirSync(join(GENERATED, folder)).map((file) => [
        `${prefix}/${folder}/${file}`,
        readFileSync(join(GENERATED, folder, file), 'utf8'),
      ]),
    ),
  );

/** readMigrationFiles of drizzle-orm 1.0 itself: what the real migrator would apply. */
const migratorOf1 = (folder: string): Array<{ name: string }> =>
  readMigrationFilesFrom(DRIZZLE_1, folder) as Array<{ name: string }>;

describe('readJournaledMigrations: the drizzle-kit 1.0 layout (one folder per migration)', () => {
  it('the fixture is what drizzle-kit 1.0 writes: two timestamped folders, migration.sql and snapshot.json, nothing at the root', () => {
    expect(
      readdirSync(GENERATED).map((folder) => [folder, readdirSync(join(GENERATED, folder)).sort()]),
    ).toEqual([
      [FIRST, ['migration.sql', 'snapshot.json']],
      [SECOND, ['migration.sql', 'snapshot.json']],
    ]);
  });

  it('tags are the folder names, chunks by breakpoints, file sha256 and when of the folder timestamp (UTC)', () => {
    const second = readFileSync(join(GENERATED, SECOND, 'migration.sql'), 'utf8');

    const migrations = readJournaledMigrations(GENERATED, { drizzleFrom: DRIZZLE_1 });

    expect(migrations.map((migration) => migration.tag)).toEqual([FIRST, SECOND]);
    expect(migrations[1]?.chunks).toEqual(second.split('--> statement-breakpoint'));
    expect(migrations[1]?.chunks).toHaveLength(2);
    expect(migrations[1]?.sha256).toBe(createHash('sha256').update(second).digest('hex'));
    expect(migrations.map((migration) => migration.when)).toEqual([
      Date.UTC(2026, 10, 29, 12, 53, 59),
      Date.UTC(2026, 10, 29, 12, 54, 12),
    ]);
  });

  it('Finder metadata (.DS_Store) next to the folders is not an entry', () => {
    const project = fixtureProject({ ...generatedAt('m'), 'm/.DS_Store': 'binary' });
    try {
      expect(
        readJournaledMigrations(join(project.root, 'm'), { drizzleFrom: DRIZZLE_1 }).map((m) => m.tag),
      ).toEqual([FIRST, SECOND]);
    } finally {
      project.cleanup();
    }
  });
});

describe('readJournaledMigrations: a 1.0 directory the migrator would read partly is a refusal', () => {
  const project = fixtureProject({
    ...generatedAt('both'),
    'both/meta/_journal.json': JSON.stringify({ entries: [{ idx: 0, when: 1, tag: '0000_old' }] }),
    'both/0000_old.sql': 'DROP TABLE "users";',
    ...generatedAt('stray'),
    'stray/0002_late.sql': 'DROP TABLE "users";',
    ...generatedAt('nosql'),
    'nosql/20261130000000_lost/snapshot.json': '{}',
    ...generatedAt('dirsql'),
    'dirsql/20261130000000_odd/migration.sql/x': 'DROP TABLE "users";',
    ...generatedAt('badname'),
    'badname/later_drop/migration.sql': 'DROP TABLE "users";',
    ...generatedAt('oldmeta'),
    'oldmeta/meta/0000_snapshot.json': '{}',
    'empty/.keep-out': null,
    'a-file': 'not a directory',
  });
  afterAll(() => project.cleanup());
  const at = (folder: string): string => join(project.root, folder);

  it('fixture control: the real 1.0 migrator skips these entries silently or applies the misnamed one (the gate must refuse them)', () => {
    // `dirsql` is left out: there the migrator itself fails (EISDIR), the gate only names the cause.
    expect(['stray', 'nosql', 'badname', 'oldmeta'].map((folder) => migratorOf1(at(folder)).length)).toEqual([
      2, 2, 3, 2,
    ]);
  });

  it.each([
    ['both', /both migration layouts in one directory: .*20261129125359_first, 20261129125412_second/],
    ['stray', /0002_late\.sql: not a migration folder of the drizzle-kit 1\.0 layout/],
    ['nosql', /20261130000000_lost\/migration\.sql: missing/],
    ['dirsql', /20261130000000_odd\/migration\.sql: not a file/],
    ['badname', /later_drop: the folder name is not <14-digit timestamp>_<name>/],
    ['oldmeta', /has no meta\/_journal\.json.*meta\/migration\.sql: missing/],
  ])('%s', (folder, failure) => {
    expect(() => readJournaledMigrations(at(folder), { drizzleFrom: DRIZZLE_1 })).toThrow(failure);
  });

  it('both layouts are refused whichever drizzle-orm reads them (0.45 too)', () => {
    expect(() => readJournaledMigrations(at('both'), { drizzleFrom: LIBRARY_ROOT })).toThrow(
      /both migration layouts/,
    );
  });

  it('an empty directory is "neither layout", not "no migrations"', () => {
    expect(() => readJournaledMigrations(at('empty/.keep-out'), { drizzleFrom: DRIZZLE_1 })).toThrow(
      /neither meta\/_journal\.json \(drizzle-kit 0\.45\) nor migration folders/,
    );
  });

  it('a migrations path that is not a readable directory is a refusal', () => {
    expect(() => readJournaledMigrations(at('a-file'), { drizzleFrom: DRIZZLE_1 })).toThrow(
      /migrations directory .*a-file not read: .*ENOTDIR/,
    );
  });

  it('an unreadable migration.sql is a refusal', () => {
    const unreadable = fixtureProject({ ...generatedAt('m') });
    const sql = join(unreadable.root, 'm', SECOND, 'migration.sql');
    chmodSync(sql, 0o000);
    try {
      // Fixture control: the file really cannot be read by this process (under root it could, and the
      // case would prove nothing).
      expect(() => readFileSync(sql)).toThrow(/EACCES/);
      expect(() => readJournaledMigrations(join(unreadable.root, 'm'), { drizzleFrom: DRIZZLE_1 })).toThrow(
        /20261129125412_second\/migration\.sql: not readable/,
      );
    } finally {
      chmodSync(sql, statSync(join(unreadable.root, 'm', FIRST, 'migration.sql')).mode);
      unreadable.cleanup();
    }
  });

  it('the 1.0 layout read by drizzle-orm 0.45 (which knows only the journal) is a refusal that names 1.0', () => {
    expect(() => readJournaledMigrations(GENERATED, { drizzleFrom: LIBRARY_ROOT })).toThrow(
      /not read by the drizzle-orm migrator: .*_journal\.json.*needs drizzle-orm 1\.0/,
    );
  });
});

/** A fake drizzle-orm 1.0 migrator: reads the folders like the real one, but can reorder them or drop the names. */
const fakeMigrator = (mode: 'reversed' | 'nameless'): string =>
  [
    "const { readdirSync, readFileSync } = require('node:fs');",
    "const { createHash } = require('node:crypto');",
    'exports.readMigrationFiles = ({ migrationsFolder }) => {',
    '  const files = readdirSync(migrationsFolder).sort().map((name) => {',
    "    const sql = readFileSync(migrationsFolder + '/' + name + '/migration.sql', 'utf8');",
    "    return { sql: sql.split('--> statement-breakpoint'), bps: true, folderMillis: 0, hash: createHash('sha256').update(sql).digest('hex'), name };",
    '  });',
    `  return ${mode === 'reversed' ? 'files.reverse()' : 'files.map(({ name, ...rest }) => rest)'};`,
    '};',
    '',
  ].join('\n');

describe('readJournaledMigrations: the 1.0 tag is the folder name, and the position is checked', () => {
  const project = fixtureProject({
    'reversed/node_modules/drizzle-orm/package.json': JSON.stringify({ name: 'drizzle-orm' }),
    'reversed/node_modules/drizzle-orm/migrator.js': fakeMigrator('reversed'),
    'nameless/node_modules/drizzle-orm/package.json': JSON.stringify({ name: 'drizzle-orm' }),
    'nameless/node_modules/drizzle-orm/migrator.js': fakeMigrator('nameless'),
  });
  afterAll(() => project.cleanup());

  it.each([
    [
      'reversed',
      /diverged at position 0: folder 20261129125359_first, migrator migration 20261129125412_second/,
    ],
    ['nameless', /diverged at position 0: folder 20261129125359_first, migrator migration without a name/],
  ])('a migrator that answers %s is a refusal, not tags on other SQL', (fake, failure) => {
    expect(() => readJournaledMigrations(GENERATED, { drizzleFrom: join(project.root, fake) })).toThrow(
      failure,
    );
  });
});

describe('migration gates on the drizzle-kit 1.0 layout', () => {
  const REASON =
    'The previous version of the application never reads users_name_idx: measured on production and in the schema review.';
  const evaluate = (allowlist: unknown) =>
    evaluateDestructiveMigrations({ migrationsFolder: GENERATED, allowlist, drizzleFrom: DRIZZLE_1 });

  it('the DROP INDEX of the second migration is a violation without an entry', () => {
    const report = evaluate([]);

    expect(report.readFailure).toBeNull();
    expect(report.migrations.map((migration) => migration.tag)).toEqual([FIRST, SECOND]);
    expect(report.missing).toEqual([
      expect.stringMatching(/^20261129125412_second · DROP INDEX · users_name_idx — /),
    ]);
  });

  it('an entry naming the 1.0 folder allows it', () => {
    const report = evaluate([
      { migration: SECOND, operation: 'DROP INDEX', objects: ['users_name_idx'], reason: REASON },
    ]);

    expect([report.readFailure, report.missing, report.stale, report.invalid]).toEqual([null, [], [], []]);
  });

  it('a refused layout is a readFailure of the gate, not an empty report', () => {
    const project = fixtureProject({ ...generatedAt('m'), 'm/0002_late.sql': 'DROP TABLE "users";' });
    try {
      const destructive = evaluateDestructiveMigrations({
        migrationsFolder: join(project.root, 'm'),
        allowlist: [],
        drizzleFrom: DRIZZLE_1,
      });
      const blocking = evaluateBlockingMigrations({
        migrationsFolder: join(project.root, 'm'),
        allowlist: [],
        drizzleFrom: DRIZZLE_1,
      });

      expect([destructive.readFailure, blocking.readFailure]).toEqual([
        expect.stringMatching(/0002_late\.sql: not a migration folder/),
        expect.stringMatching(/0002_late\.sql: not a migration folder/),
      ]);
      expect([destructive.migrations, blocking.migrations]).toEqual([[], []]);
    } finally {
      project.cleanup();
    }
  });

  it('the blocking gate reads the 1.0 layout too', () => {
    const report = evaluateBlockingMigrations({
      migrationsFolder: GENERATED,
      allowlist: [],
      drizzleFrom: DRIZZLE_1,
    });

    expect(report.readFailure).toBeNull();
    expect(report.migrations.map((migration) => migration.tag)).toEqual([FIRST, SECOND]);
    expect(report.statementCount).toBe(4);
  });
});
