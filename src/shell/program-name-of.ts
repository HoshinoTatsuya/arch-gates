import type { ShellWord } from './types/shell-word.type';

/**
 * Имя программы по слову на месте команды: последний сегмент пути без
 * расширения запуска (`node_modules/.bin/jest` → `jest`, `jest.cmd` → `jest`,
 * `"${BIN}/jest-groups"` → `jest-groups`). Подстановка в самом имени (`$J`,
 * `"$@"`, `${X}-groups`) — `null`: программа из текста не определяется.
 */
export const programNameOf = (word: ShellWord): string | null => {
  let tail = '';
  for (const part of word.parts) {
    if (part.kind !== 'literal') {
      tail = '\u0000';
      continue;
    }
    const text = part.text.replaceAll('\\', '/');
    tail = text.includes('/') ? text.slice(text.lastIndexOf('/') + 1) : tail + text;
  }
  if (tail.includes('\u0000') || tail === '') {
    return null;
  }
  return tail.replace(/\.(?:cmd|exe|bat|ps1|js|cjs|mjs)$/i, '');
};
