import { deepFreeze } from '../deep-freeze';

/**
 * Shell keywords — only in command position and unquoted: `echo done`
 * prints the word, while `done` after `;` closes a loop. `{`, `}`, `!`, `[[`, `]]`
 * are keywords too (separated by a space), not metacharacters.
 */
export const SHELL_RESERVED_WORDS = [
  'if',
  'then',
  'elif',
  'else',
  'fi',
  'while',
  'until',
  'do',
  'done',
  'for',
  'select',
  'in',
  'case',
  'esac',
  'function',
  '{',
  '}',
  '!',
  '[[',
  ']]',
] as const;

deepFreeze(SHELL_RESERVED_WORDS);
