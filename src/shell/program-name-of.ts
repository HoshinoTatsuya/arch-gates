import type { ShellWord } from './types/shell-word.type';

/**
 * The program name from the word in command position: the last path segment without
 * the launch extension (`node_modules/.bin/jest` → `jest`, `jest.cmd` → `jest`,
 * `"${BIN}/jest-groups"` → `jest-groups`). A substitution in the name itself (`$J`,
 * `"$@"`, `${X}-groups`) gives `null`: the program cannot be determined from the text.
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
