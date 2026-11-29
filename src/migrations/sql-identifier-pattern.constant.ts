/**
 * An SQL identifier as a regular expression without groups: double-quoted (with
 * a doubled quote inside) or plain.
 */
export const SQL_IDENTIFIER_PATTERN = String.raw`(?:"(?:[^"]|"")+"|[A-Za-z_][A-Za-z0-9_$]*)`;
