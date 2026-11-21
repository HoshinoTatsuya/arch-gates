import { sqlObjectName } from './sql-object-name';
import { SQL_QUALIFIED_NAME_PATTERN } from './sql-qualified-name-pattern.constant';

/**
 * Таблица, которую создаёт оператор миграции (`CREATE TABLE …`), по тексту без
 * литералов; не создание таблицы — null.
 *
 * Гейт копит такие имена по операторам миграции: таблицу, созданную раньше в
 * той же миграции, не видит ни одна другая сессия, и ограничение на ней
 * прежнюю версию приложения не задевает.
 *
 * `CREATE TABLE IF NOT EXISTS` — тоже null: на базе, где таблица уже есть,
 * оператор ничего не создаёт, и дальше в миграции она СУЩЕСТВУЮЩАЯ.
 *
 * `CREATE TABLE … AS <запрос>` — тоже создание: без него ограничение на
 * таблице из запроса читалось бы сужением существующей.
 */
export function createdTableOf(masked: string): string | null {
  const match = new RegExp(String.raw`^CREATE TABLE (${SQL_QUALIFIED_NAME_PATTERN})(?: ?\(| AS )`, 'i').exec(
    masked.trim(),
  );
  return match === null ? null : sqlObjectName(match[1] ?? '');
}
