import type { ShellWord } from './types/shell-word.type';

/** Текст слова, если он известен без исполнения (только литералы), иначе `null`. */
export const staticWordText = (word: ShellWord): string | null =>
  word.parts.every((part) => part.kind === 'literal')
    ? word.parts.map((part) => (part.kind === 'literal' ? part.text : '')).join('')
    : null;
