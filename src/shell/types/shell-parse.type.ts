import type { ShellCommand } from './shell-command.type';

/**
 * Итог разбора скрипта. Не разобрано — `ok: false` с причиной и строкой:
 * «не смог разобрать» и «вызова нет» — разные ответы, и правило обязано
 * судить первый как нарушение.
 */
export type ShellParse =
  | { readonly ok: true; readonly commands: readonly ShellCommand[] }
  | { readonly ok: false; readonly reason: string };
