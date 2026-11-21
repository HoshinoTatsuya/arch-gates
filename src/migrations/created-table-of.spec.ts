import { createdTableOf } from './created-table-of';

describe('createdTableOf: таблица, которую создаёт оператор', () => {
  it.each([
    ['CREATE TABLE "image_hash_aliases" ("old_hash" char(32) PRIMARY KEY NOT NULL)', 'image_hash_aliases'],
    ['CREATE TABLE public.settings ("scope" varchar(32))', 'settings'],
    ['CREATE TABLE "items-hosts"("id" uuid)', 'items-hosts'],
    // Таблица из запроса — тоже создание (внешний аудит 14.11.2026).
    ['CREATE TABLE "copy" AS SELECT * FROM "t"', 'copy'],
    ['CREATE TABLE public.copy ("a") AS TABLE "t"', 'copy'],
  ])('%s → %s', (sql, table) => {
    expect(createdTableOf(sql)).toBe(table);
  });

  it.each([
    // На базе, где таблица уже есть, оператор ничего не создаёт.
    ['CREATE TABLE IF NOT EXISTS "t" ("id" uuid)'],
    ['CREATE TABLE IF NOT EXISTS "copy" AS SELECT * FROM "t"'],
    ['CREATE MATERIALIZED VIEW "mv" AS SELECT 1'],
    ['CREATE INDEX "i" ON "t" USING btree ("a")'],
    ['ALTER TABLE "t" ADD COLUMN "c" text'],
  ])('не создание таблицы — null: %s', (sql) => {
    expect(createdTableOf(sql)).toBeNull();
  });
});
