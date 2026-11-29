import { SQL_IDENTIFIER_PATTERN } from './sql-identifier-pattern.constant';

/** An SQL object name with or without a schema, as a regular expression without groups. */
export const SQL_QUALIFIED_NAME_PATTERN = String.raw`${SQL_IDENTIFIER_PATTERN}(?:\.${SQL_IDENTIFIER_PATTERN})?`;
