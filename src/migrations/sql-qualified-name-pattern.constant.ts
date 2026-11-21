import { SQL_IDENTIFIER_PATTERN } from './sql-identifier-pattern.constant';

/** Имя объекта SQL со схемой или без, регулярным выражением без групп. */
export const SQL_QUALIFIED_NAME_PATTERN = String.raw`${SQL_IDENTIFIER_PATTERN}(?:\.${SQL_IDENTIFIER_PATTERN})?`;
