import { createdTableOf } from './created-table-of';

describe('createdTableOf: the table a statement creates', () => {
  it.each([
    ['CREATE TABLE "image_hash_aliases" ("old_hash" char(32) PRIMARY KEY NOT NULL)', 'image_hash_aliases'],
    ['CREATE TABLE public.settings ("scope" varchar(32))', 'settings'],
    ['CREATE TABLE "items-hosts"("id" uuid)', 'items-hosts'],
    // A table from a query is creation too (external audit 14.11.2026).
    ['CREATE TABLE "copy" AS SELECT * FROM "t"', 'copy'],
    ['CREATE TABLE public.copy ("a") AS TABLE "t"', 'copy'],
  ])('%s → %s', (sql, table) => {
    expect(createdTableOf(sql)).toBe(table);
  });

  it.each([
    // On a database where the table already exists, the statement creates nothing.
    ['CREATE TABLE IF NOT EXISTS "t" ("id" uuid)'],
    ['CREATE TABLE IF NOT EXISTS "copy" AS SELECT * FROM "t"'],
    ['CREATE MATERIALIZED VIEW "mv" AS SELECT 1'],
    ['CREATE INDEX "i" ON "t" USING btree ("a")'],
    ['ALTER TABLE "t" ADD COLUMN "c" text'],
  ])('not a table creation — null: %s', (sql) => {
    expect(createdTableOf(sql)).toBeNull();
  });
});
