import { deepFreeze } from '../deep-freeze';

/**
 * Ключевые слова оболочки — только на месте команды и без кавычек: `echo done`
 * печатает слово, а `done` после `;` закрывает цикл. `{`, `}`, `!`, `[[`, `]]`
 * — тоже ключевые слова (отделяются пробелом), а не метазнаки.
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
