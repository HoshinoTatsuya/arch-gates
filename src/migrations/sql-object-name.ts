import { SQL_IDENTIFIER_PATTERN } from './sql-identifier-pattern.constant';

/**
 * An object name the way Postgres stores it: a plain identifier is lowered to
 * lower case, a quoted one stays as is, the `public` schema is omitted.
 * Text that is not a name is null, not "a similar name".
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
