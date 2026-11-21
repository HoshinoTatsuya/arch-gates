// src/architecture/destructive-migrations.spec.ts — the evaluation function, asserted field by field.
import { resolve } from 'node:path';
import { evaluateDestructiveMigrations } from '@hoshinotatsuya/arch-gates';
import allowlist from './allowlists/destructive-migrations.json';

describe('destructive DDL in migrations only with a reason', () => {
  const report = evaluateDestructiveMigrations({
    migrationsFolder: resolve(__dirname, '..', 'db', 'migrations'),
    allowlist,
    allowlistPath: 'src/architecture/allowlists/destructive-migrations.json',
  });

  it('migrations were read by the drizzle migrator and the sample did not degenerate', () => {
    expect(report.readFailure).toBeNull();
    // Measured on this project: keep thresholds just below the real numbers.
    expect(report.migrations.length).toBeGreaterThanOrEqual(3);
    expect(report.statementCount).toBeGreaterThanOrEqual(20);
  });

  it('every statement is classified', () => {
    expect(report.unclassified).toEqual([]);
  });

  it('every operation that needs a reason has an allowlist entry', () => {
    expect(report.missing).toEqual([]);
  });

  it('no stale, repeated or malformed entries', () => {
    expect({ stale: report.stale, repeated: report.repeated, invalid: report.invalid }).toEqual({
      stale: [],
      repeated: [],
      invalid: [],
    });
  });
});
