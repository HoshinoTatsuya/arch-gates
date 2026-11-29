import type { ShellWord } from './types/shell-word.type';

/** The text of a word if it is known without execution (only literals), otherwise `null`. */
export const staticWordText = (word: ShellWord): string | null =>
  word.parts.every((part) => part.kind === 'literal')
    ? word.parts.map((part) => (part.kind === 'literal' ? part.text : '')).join('')
    : null;
