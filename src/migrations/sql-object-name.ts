import { SQL_IDENTIFIER_PATTERN } from './sql-identifier-pattern.constant';

/**
 * Имя объекта так, как его хранит Postgres: простой идентификатор приводится к
 * нижнему регистру, в кавычках остаётся как есть, схема `public` опускается.
 * Текст, не являющийся именем, — null, а не «похожее имя».
 */
export function sqlObjectName(raw: string): string | null {
  const match = new RegExp(String.raw`^(${SQL_IDENTIFIER_PATTERN})(?:\.(${SQL_IDENTIFIER_PATTERN}))?$`).exec(
    raw.trim(),
  );
  if (match === null) {
    return null;
  }
  const parts = [match[1], match[2]]
    .filter((part): part is string => part !== undefined)
    .map((part) => (part.startsWith('"') ? part.slice(1, -1).replaceAll('""', '"') : part.toLowerCase()));
  return parts.length === 2 && parts[0] === 'public' ? (parts[1] ?? null) : parts.join('.');
}
